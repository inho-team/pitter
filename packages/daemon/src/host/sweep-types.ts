export type SweepProcess = {
  pid: number
  ppid: number
  started: number
  runtime: boolean
  scope?: string
  protected?: boolean
}
