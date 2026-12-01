import { crc32 } from 'node:zlib'
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { MAX_PREVIEW_BYTES, readPreviewPng } from './preview-png'

let workspace: string
let output: string
let png: Buffer
beforeEach(async () => {
  workspace = await mkdtemp(join(await realpath(tmpdir()), 'orca-artifact-test-'))
  output = join(workspace, 'job')
  await mkdir(output)
  png = await readFile(resolve('docs/assets/compose-preview/Harbor_0.png'))
})
afterEach(async () => rm(workspace, { recursive: true, force: true }))

it('rejects a renderer image reached through a directory link to a different job', async () => {
  const other = join(workspace, 'other-job')
  await mkdir(other)
  await writeFile(join(other, 'other.png'), png)
  await symlink(other, join(output, 'alias'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(
    readPreviewPng(output, join(output, 'alias', 'other.png'), MAX_PREVIEW_BYTES)
  ).rejects.toThrow('outside')
})

it('enforces the decoded pixel and encoded byte limits even for a checksummed header', async () => {
  const image = join(output, 'forecast.png')
  await writeFile(image, png)
  await expect(readPreviewPng(output, image, png.length - 1)).rejects.toThrow('size limit')
  await expect(readPreviewPng(output, image, MAX_PREVIEW_BYTES)).resolves.toMatchObject({
    width: 420,
    height: 210
  })
  png.writeUInt32BE(8150, 16)
  png.writeUInt32BE(8150, 20)
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29)
  await writeFile(image, png)
  await expect(readPreviewPng(output, image, MAX_PREVIEW_BYTES)).rejects.toThrow('dimensions')
})

it('rejects damaged image data and appended bytes before transfer to the editor', async () => {
  const image = join(output, 'forecast.png')
  await writeFile(image, Buffer.concat([png, Buffer.from('extra')]))
  await expect(readPreviewPng(output, image, MAX_PREVIEW_BYTES)).rejects.toThrow('invalid PNG')
  png[50] ^= 1
  await writeFile(image, png)
  await expect(readPreviewPng(output, image, MAX_PREVIEW_BYTES)).rejects.toThrow('invalid PNG')
})
