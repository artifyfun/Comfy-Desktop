import type { NewWindowDashboardPage } from '../shared/dashboardPages'

export interface KnownSettings {
  cacheDir: string
  maxCachedDownloads: number
  onAppClose: 'tray' | 'quit'
  modelsDirs: string[]
  inputDir: string
  outputDir: string
  installDir: string
  language?: string
  theme?: string
  autoUpdate?: boolean
  /**
   * 工作台 agent 沙箱档位（fork 独有）:
   * - 'standard'(默认): A+B —— 产物另存为(系统保存对话框) + 本地文件引用;
   *   decide 沙箱保持 workspace-write,不直接写用户目录
   * - 'full': C —— 完全放开,decide 沙箱 danger-full-access,agent 可读写
   *   用户电脑任意路径(仅当用户显式开启;风险自担)
   */
  workbenchAgentAccess?: 'standard' | 'full'
  /**
   * 工作台 agent 传输通道（fork 独有，实验）:'exec'(默认)| 'appserver'(codex app-server)|
   * 'acp'(外部 ACP agent,Agent Client Protocol,见 agui/acp/)|
   * 'claude'(Claude Code CLI stream-json,见 agui/claude/)。
   */
  workbenchAgentTransport?: 'exec' | 'appserver' | 'acp' | 'claude'
  /** 外部 agent 通道的二进制（fork 独有）:'acp' 必填(如 "kimi"/"qwen");'claude' 缺省 'claude'
   * 走 PATH。二进制需支持对应协议(ACP server 模式 / claude -p stream-json)。 */
  workbenchAcpAgentBin?: string
  autoInstallUpdates?: boolean
  autoLaunchOnStartup?: string
  autoStartAwaitingFirstStart?: string
  confirmBeforeClosingWindow?: boolean
  openComfyInNewWindow?: boolean
  startPage?: NewWindowDashboardPage
  keepComfyRunningWhenWindowCloses?: boolean
  warnBeforeRunningMultipleInstances?: boolean
  hardwareAcceleration?: boolean
  pypiMirror?: string
  useChineseMirrors?: boolean
  chineseMirrorsPrompted?: boolean
  telemetryEnabled?: boolean
  betaFeaturesEnabled?: boolean
  agentEnabled?: boolean
  firstUseCompleted?: boolean
  minimaxAnnouncementSeen?: boolean
  cloudNodesAnnouncementSeen?: boolean
  comfyRouterAnnouncementSeen?: boolean
  hasSeenCentralPillHint?: boolean
  homeTourAudience?: 'new' | 'updated'
  homeTourDone?: boolean
  betaNoticeAnnouncedArgs?: string[]
  hideCloudFromPicker?: boolean
  oemManagedModelDirs?: string[]
  oemWorkflowImportVersion?: number
  lastSaveDialogDir?: string
  dashboardWorkspaceId?: string
  pendingDownloadedUpdateVersion?: string
  lastStartupUpdateAttemptVersion?: string
  startupInstallNotReadyVersion?: string
  startupInstallNotReadyCount?: number
  pendingDesktopUpdateAttemptId?: string
  pendingDesktopUpdateAttemptVersion?: string
  installUpdatesOnStartup?: boolean
  showInstallerUI?: boolean
}

export type KnownSettingKey = keyof KnownSettings
