const { createServer } = require('./index');
const WebSocket = require('ws');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const PORT = 8089;

function waitForMessage(ws, predicate, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);

    function onMsg(raw) {
      const msg = JSON.parse(raw.toString());
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    }

    ws.on('message', onMsg);
  });
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, json: JSON.parse(body) });
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simplelists-sync-test-'));
  let instance = createServer({ dataDir: tmpDir });

  await new Promise(resolve => instance.server.listen(PORT, resolve));
  console.log(`Test sync & signaling server running on port ${PORT} (dataDir: ${tmpDir})`);

  try {
    // 1. Test /health endpoint and CORS / PNA headers
    const health = await httpGetJson(`http://localhost:${PORT}/health`);
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.json.status, 'ok');
    assert.strictEqual(health.json.syncEnabled, true);
    assert.strictEqual(health.headers['access-control-allow-origin'], '*');
    assert.strictEqual(health.headers['access-control-allow-private-network'], 'true');

    // 2. Test WebRTC Signaling (existing protocol)
    const ws1 = new WebSocket(`ws://localhost:${PORT}`);
    const ws2 = new WebSocket(`ws://localhost:${PORT}`);
    await Promise.all([
      new Promise(r => ws1.on('open', r)),
      new Promise(r => ws2.on('open', r))
    ]);

    const messages1 = [];
    const messages2 = [];
    ws1.on('message', m => messages1.push(JSON.parse(m.toString())));
    ws2.on('message', m => messages2.push(JSON.parse(m.toString())));

    ws1.send(JSON.stringify({ type: 'join', roomId: 'test-room', peerId: 'peer-1' }));
    await new Promise(r => setTimeout(r, 80));
    assert(messages1.some(m => m.type === 'peer-list' && m.peers.length === 0), 'Peer 1 should receive empty peer-list');

    ws2.send(JSON.stringify({ type: 'join', roomId: 'test-room', peerId: 'peer-2' }));
    await new Promise(r => setTimeout(r, 80));
    assert(messages2.some(m => m.type === 'peer-list' && m.peers.includes('peer-1')), 'Peer 2 should see peer-1');
    assert(messages1.some(m => m.type === 'peer-joined' && m.peerId === 'peer-2'), 'Peer 1 should see peer-2 joined');

    ws1.send(JSON.stringify({ type: 'offer', targetPeerId: 'peer-2', offer: { type: 'offer', sdp: 'dummy-offer' } }));
    await new Promise(r => setTimeout(r, 80));
    assert(messages2.some(m => m.type === 'offer' && m.senderPeerId === 'peer-1' && m.offer.sdp === 'dummy-offer'));

    ws2.send(JSON.stringify({ type: 'answer', targetPeerId: 'peer-1', answer: { type: 'answer', sdp: 'dummy-answer' } }));
    await new Promise(r => setTimeout(r, 80));
    assert(messages1.some(m => m.type === 'answer' && m.senderPeerId === 'peer-2' && m.answer.sdp === 'dummy-answer'));

    // 3. Test Persistent JSON Sync (role: 'sync' does not pollute WebRTC peers)
    const syncA = new WebSocket(`ws://localhost:${PORT}`);
    await new Promise(r => syncA.on('open', r));

    const helloPromise = waitForMessage(syncA, m => m.type === 'server-hello');
    syncA.send(JSON.stringify({
      type: 'join',
      roomId: 'sync-room-1',
      peerId: 'device-A',
      role: 'sync',
      authToken: 'secret-token-abc'
    }));
    const hello = await helloPromise;
    assert.strictEqual(hello.syncEnabled, true);
    assert.strictEqual(hello.listCount, 0);

    // Push real list + untouched sample list (sample list must be ignored!)
    const sampleList = {
      id: 'list-sample',
      name: 'My Tasks',
      status: 'active',
      isSample: true,
      createdAt: 1000,
      updatedAt: 1000,
      folders: [],
      items: []
    };
    const realList = {
      id: 'list-1',
      name: 'Groceries',
      status: 'active',
      createdAt: 1000,
      updatedAt: 1000,
      folders: [
        { id: 'folder-1', name: 'Produce', parentId: null, position: 1, isCollapsed: false, status: 'active', createdAt: 1000, updatedAt: 1000 }
      ],
      items: [
        { id: 'item-1', text: 'Apples', details: '', priority: 10, folderId: 'folder-1', status: 'open', position: 1, createdAt: 1000, updatedAt: 1000 }
      ]
    };

    const pushAckPromise = waitForMessage(syncA, m => m.type === 'server_sync_ack');
    syncA.send(JSON.stringify({
      type: 'server_sync_push',
      lists: [sampleList, realList]
    }));
    const pushAck = await pushAckPromise;
    assert.strictEqual(pushAck.listCount, 1, 'Sample list must not be stored on server');

    // Verify JSON file exists on disk and is valid readable JSON
    const roomFile = path.join(tmpDir, 'sync-room-1.json');
    assert(fs.existsSync(roomFile), 'Room JSON file should exist on disk');
    const diskJson = JSON.parse(fs.readFileSync(roomFile, 'utf8'));
    assert.strictEqual(diskJson.lists.length, 1);
    assert.strictEqual(diskJson.lists[0].name, 'Groceries');
    assert(diskJson.authTokenHash && diskJson.authTokenHash !== 'secret-token-abc', 'Auth token should be hashed on disk');

    // 4. Test wrong authToken rejection
    const badClient = new WebSocket(`ws://localhost:${PORT}`);
    await new Promise(r => badClient.on('open', r));
    const errPromise = waitForMessage(badClient, m => m.type === 'sync_error');
    badClient.send(JSON.stringify({
      type: 'join',
      roomId: 'sync-room-1',
      peerId: 'intruder',
      role: 'sync',
      authToken: 'wrong-token'
    }));
    const authErr = await errPromise;
    assert.strictEqual(authErr.code, 'auth_failed');
    badClient.close();

    // 5. Test real-time mutation relay + folder_delete tombstone preventing zombie resurrection
    const syncB = new WebSocket(`ws://localhost:${PORT}`);
    await new Promise(r => syncB.on('open', r));
    const helloB = waitForMessage(syncB, m => m.type === 'server-hello');
    syncB.send(JSON.stringify({
      type: 'join',
      roomId: 'sync-room-1',
      peerId: 'device-B',
      role: 'sync',
      authToken: 'secret-token-abc'
    }));
    assert.strictEqual((await helloB).listCount, 1);

    const relayedMutationPromise = waitForMessage(syncB, m => m.type === 'server_mutation');
    const mutAckPromise = waitForMessage(syncA, m => m.type === 'server_mutation_ack');
    syncA.send(JSON.stringify({
      type: 'server_mutation',
      mutation: {
        type: 'folder_delete',
        listId: 'list-1',
        folderId: 'folder-1',
        fallbackParentId: null,
        deleteItems: false,
        updatedAt: 2000
      }
    }));
    await mutAckPromise;
    const relayed = await relayedMutationPromise;
    assert.strictEqual(relayed.mutation.type, 'folder_delete');

    // Now simulate an older offline device pushing stale state where folder-1 was still active at t=1000
    const staleAckPromise = waitForMessage(syncB, m => m.type === 'server_sync_ack');
    syncB.send(JSON.stringify({
      type: 'server_sync_push',
      lists: [realList]
    }));
    const staleAck = await staleAckPromise;
    assert.strictEqual(staleAck.serverHadNewerData, true, 'Server should detect newer deleted tombstone');
    const mergedFolder = staleAck.lists[0].folders.find(f => f.id === 'folder-1');
    assert.strictEqual(mergedFolder.status, 'deleted', 'Deleted folder must remain tombstoned and NOT resurrect!');

    // Close clients & signaling sockets
    ws2.close();
    await new Promise(r => setTimeout(r, 100));
    assert(messages1.some(m => m.type === 'peer-left' && m.peerId === 'peer-2'));
    ws1.close();
    syncA.close();
    syncB.close();

    // 6. Test server restart persistence from JSON file on disk
    await new Promise(r => instance.server.close(r));
    instance = createServer({ dataDir: tmpDir });
    await new Promise(r => instance.server.listen(PORT, r));

    const syncAfterRestart = new WebSocket(`ws://localhost:${PORT}`);
    await new Promise(r => syncAfterRestart.on('open', r));
    const helloRestart = waitForMessage(syncAfterRestart, m => m.type === 'server-hello');
    syncAfterRestart.send(JSON.stringify({
      type: 'join',
      roomId: 'sync-room-1',
      peerId: 'device-C',
      role: 'sync',
      authToken: 'secret-token-abc'
    }));
    assert.strictEqual((await helloRestart).listCount, 1);

    const pullPromise = waitForMessage(syncAfterRestart, m => m.type === 'server_sync_state');
    syncAfterRestart.send(JSON.stringify({ type: 'server_sync_pull' }));
    const pulled = await pullPromise;
    assert.strictEqual(pulled.lists.length, 1);
    assert.strictEqual(pulled.lists[0].items[0].text, 'Apples');
    assert.strictEqual(pulled.lists[0].folders[0].status, 'deleted');

    syncAfterRestart.close();
    await new Promise(r => instance.server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });

    console.log('All signaling & persistent JSON sync server tests passed!');
    process.exit(0);
  } catch (err) {
    console.error('Server test failed:', err);
    try { instance.server.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    process.exit(1);
  }
}

runTests();
