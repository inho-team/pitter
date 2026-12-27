import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { live, liveProject } from './live-project.js'

function addTests(path: string, kind: string) {
  for (const mode of ['EditMode', 'PlayMode']) {
    const folder = join(path, 'Assets', mode)
    mkdirSync(folder)
    writeFileSync(
      join(folder, mode + '.asmdef'),
      JSON.stringify({
        name: mode + 'Tests',
        optionalUnityReferences: ['TestAssemblies'],
        includePlatforms: mode === 'EditMode' ? ['Editor'] : [],
      }),
    )
    writeFileSync(
      join(folder, 'Smoke.cs'),
      mode === 'EditMode'
        ? `
using UnityEditor.SceneManagement;
using UnityEngine;
using NUnit.Framework;

public class SceneTest {
    [Test] public void CreateScene() {
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene);
        var camera = new GameObject("Camera").AddComponent<Camera>();
        camera.tag = "MainCamera";
        camera.orthographic = ${kind === '2d'};
        Assert.IsTrue(EditorSceneManager.SaveScene(scene, "Assets/Smoke.unity"));
    }
}`
        : `
using UnityEngine;
using NUnit.Framework;

public class RuntimeTest {
    [Test] public void IsPlaying() { Assert.IsTrue(Application.isPlaying); }
}`,
    )
  }
}

const framework = process.env.PITTER_UNITY_TEST_FRAMEWORK
it.skipIf(!live || !framework).each(['2d', '3d'])(
  'compiles, tests and builds a local %s macOS player',
  async (kind) => {
    if (!framework || !/^\d+\.\d+\.\d+$/.test(framework)) throw new Error('Expected a Test Framework version.')
    const { a, path } = liveProject({
      'com.unity.test-framework': framework,
      'com.unity.modules.imageconversion': '1.0.0',
      ...(kind === '2d' ? { 'com.unity.2d.sprite': '1.0.0' } : {}),
    })
    addTests(path, kind)
    expect((await a.detectProject(path)).dimensions).toEqual([kind])
    expect((await a.status(path)).availableTargets).toContain('StandaloneOSXUniversal')
    const compile = await a.compile(path)
    expect(
      compile.ok,
      compile.console
        .filter((e) => e.level === 'error')
        .map((e) => e.message)
        .join('\n'),
    ).toBe(true)
    for (const mode of ['EditMode', 'PlayMode'] as const) {
      expect(await a.runTests(path, mode)).toMatchObject({ passed: 1, failed: 0 })
    }
    const result = await a.build(path, {
      target: 'StandaloneOSXUniversal',
      outputPath: 'Builds/StandaloneOSXUniversal',
      development: false,
      scenes: ['Assets/Smoke.unity'],
    })
    expect(
      result.ok,
      result.console
        .filter((e) => e.level === 'error')
        .map((e) => e.message)
        .join('\n'),
    ).toBe(true)
    expect(result.bytes).toBeGreaterThan(0)
  },
  3300000,
)
