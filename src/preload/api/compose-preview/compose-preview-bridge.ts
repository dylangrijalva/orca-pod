import { ipcRenderer } from 'electron'
import type { ComposePreviewApi } from '../../../shared/compose-preview'

export const composePreviewApi: ComposePreviewApi = {
  list: (args) => ipcRenderer.invoke('composePreview:list', args),
  inspect: (args) => ipcRenderer.invoke('composePreview:inspect', args),
  trust: (args) => ipcRenderer.invoke('composePreview:trust', args),
  render: (args) => ipcRenderer.invoke('composePreview:render', args),
  cancel: (args) => ipcRenderer.invoke('composePreview:cancel', args),
  checkSetup: () => ipcRenderer.invoke('composePreview:checkSetup'),
  chooseExecutable: () => ipcRenderer.invoke('composePreview:chooseExecutable'),
  resetExecutable: () => ipcRenderer.invoke('composePreview:resetExecutable')
}
