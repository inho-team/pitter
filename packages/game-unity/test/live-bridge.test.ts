import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import { it, expect } from 'vitest'
import { live, liveProject } from './live-project.js'

const bootstrap = `
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

[InitializeOnLoad]
public static class BridgeSmoke {
    static BridgeSmoke() { EditorApplication.update += CheckExit; }

    public static void Start() {
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene);
        var camera = new GameObject("SmokeCamera").AddComponent<Camera>();
        camera.tag = "MainCamera";
        EditorSceneManager.SaveScene(scene, "Assets/Smoke.unity");
        EditorApplication.ExecuteMenuItem("Pitter/Bridge/Start");
    }

    static void CheckExit() {
        if (!File.Exists(Path.Combine(Application.dataPath, "../finish"))) return;
        EditorApplication.ExecuteMenuItem("Pitter/Bridge/Stop");
        EditorApplication.Exit(0);
    }
}`

it.skipIf(!live || process.env.PITTER_UNITY_LIVE_BRIDGE !== '1')(
  'connects to a disposable graphical editor across script and play mode reloads',
  async () => {
    const { workspace, path, editor, a } = liveProject({
      'com.unity.modules.imageconversion': '1.0.0',
      'com.unity.modules.jsonserialize': '1.0.0',
    })
    writeFileSync(join(path, 'Assets/Editor/BridgeSmoke.cs'), bootstrap)
    const file = 'Assets/Smoke.cs'
    const before = 'public class Smoke {}'
    writeFileSync(join(path, file), before)
    const child = spawn(
      editor,
      ['-projectPath', path, '-executeMethod', 'BridgeSmoke.Start', '-logFile', join(workspace, 'editor.log')],
      { stdio: 'ignore' },
    )
    const closed = once(child, 'close')
    try {
      const deadline = Date.now() + 240000
      while (!(await a.status(path)).bridgeConnected) {
        if (child.exitCode !== null || Date.now() >= deadline) throw new Error('Editor bridge did not start.')
        await delay(1000)
      }
      const descriptor = join(path, 'Library/Pitter/bridge.json')
      if (process.platform !== 'win32') expect(statSync(descriptor).mode & 0o777).toBe(0o600)
      const { port } = JSON.parse(readFileSync(descriptor, 'utf8'))
      const anonymous = new WebSocket('ws://127.0.0.1:' + port + '/', { handshakeTimeout: 3000 })
      await expect(once(anonymous, 'open')).rejects.toThrow()
      expect(await a.readHierarchy(path)).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'SmokeCamera' })]),
      )
      expect(
        await a.patchAsset(path, file, { before, after: 'public class Smoke { public int value; }' }),
      ).toMatchObject({ changed: true })
      expect(await a.setPlayMode(path, 'enter')).toBe(true)
      const shot = await a.captureScreenshot(path, { camera: 'SmokeCamera', width: 320, height: 180 })
      expect(existsSync(shot.path)).toBe(true)
      expect(await a.setPlayMode(path, 'exit')).toBe(false)
    } finally {
      writeFileSync(join(path, 'finish'), '')
      await closed
    }
    expect(existsSync(join(path, 'Library/Pitter/bridge.json'))).toBe(false)
  },
  720000,
)
