import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { closeTestStores, createStore, testState, writeDataFile } from './persistence-test-harness'
import { sanitizeRendererSettingsUpdate } from '../ipc/settings/renderer-settings-update'

it('requires an explicit boolean opt-in across profile upgrades and preserves the shared SDK', async () => {
  testState.dir = await mkdtemp(join(tmpdir(), 'orca-compose-profile-'))
  try {
    writeDataFile({
      schemaVersion: 1,
      repos: [],
      worktreeMeta: {},
      ui: {},
      workspaceSession: {},
      settings: {
        composePreviewEnabled: 'true',
        androidCliPath: {},
        androidSdkPath: '/android-sdk',
        mobileEmulatorEnabled: true
      }
    })
    const store = createStore()
    expect(store.getSettings()).toMatchObject({
      composePreviewEnabled: false,
      composePreviewAutoRefresh: true,
      androidCliPath: null,
      mobileEmulatorEnabled: true,
      androidSdkPath: '/android-sdk'
    })
    const updates = sanitizeRendererSettingsUpdate({
      composePreviewEnabled: true,
      composePreviewAutoRefresh: false,
      androidCliPath: '/unreviewed/command'
    })
    await store.updateSettingsAndFlush(updates)
    await closeTestStores()
    expect(createStore().getSettings()).toMatchObject({
      composePreviewEnabled: true,
      composePreviewAutoRefresh: false,
      androidCliPath: null,
      androidSdkPath: '/android-sdk'
    })
  } finally {
    await closeTestStores()
    await rm(testState.dir, { recursive: true, force: true })
  }
})

it('keeps main-owned project approvals across restarts until previews are disabled', async () => {
  testState.dir = await mkdtemp(join(tmpdir(), 'orca-compose-trust-'))
  try {
    writeDataFile({
      schemaVersion: 1,
      repos: [],
      worktreeMeta: {},
      ui: {},
      workspaceSession: {},
      settings: { composePreviewEnabled: true }
    })
    const store = createStore()
    await store.updateSettingsAndFlush({ composePreviewTrustedProjects: ['approved'] })
    await store.updateSettingsAndFlush(
      sanitizeRendererSettingsUpdate({ composePreviewTrustedProjects: ['injected'] })
    )
    await closeTestStores()
    const restarted = createStore()
    expect(restarted.getSettings().composePreviewTrustedProjects).toEqual(['approved'])
    await restarted.updateSettingsAndFlush(
      sanitizeRendererSettingsUpdate({ composePreviewEnabled: false })
    )
    await closeTestStores()
    expect(createStore().getSettings().composePreviewTrustedProjects).toEqual([])
  } finally {
    await closeTestStores()
    await rm(testState.dir, { recursive: true, force: true })
  }
})
