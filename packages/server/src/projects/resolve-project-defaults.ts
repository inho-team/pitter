import { channelAccess, ProjectDefaults } from '@pitter/protocol'

export function resolveProjectDefaults(
  project: ProjectDefaults,
  team: ProjectDefaults,
  bot: ProjectDefaults,
  device: ProjectDefaults,
): ProjectDefaults {
  const layers = [project, team, bot, device]
  const engine = layers.find((layer) => layer.engine)?.engine
  const values: ProjectDefaults = {}
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined || Object.hasOwn(values, key)) continue
      if (layer.engine && layer.engine !== engine && ['model', 'effort', 'access'].includes(key)) continue
      Object.assign(values, { [key]: value })
    }
  }
  if (engine && values.access) values.access = channelAccess(engine, values.access)
  return ProjectDefaults.parse(values)
}
