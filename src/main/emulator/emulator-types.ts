export type EmulatorBackendKind = 'ios' | 'android'

export type EmulatorStreamCodec = 'mjpeg' | 'h264'

export type EmulatorSessionInfo = {
  deviceUdid: string
  instanceId?: string
  avdName?: string
  wsUrl: string
  streamUrl: string
  axUrl?: string
  helperPid?: number
  streamCodec?: EmulatorStreamCodec
  backend?: EmulatorBackendKind
}

export type EmulatorActiveSession = EmulatorSessionInfo & {
  worktreeId: string
  backend: EmulatorBackendKind
}
