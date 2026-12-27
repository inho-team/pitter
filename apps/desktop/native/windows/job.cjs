// This module runs exclusively inside the bundled Node supervisor.
exports.assignHostProcessToStrictKillOnCloseJob = () => {
  require('./pitter-job.node')
  return true
}
