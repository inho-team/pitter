# Project defaults

Open Settings → Projects and choose a project on the connected computer. Changing the selection edits that project only. It leaves open chats, running jobs and their permissions alone.

## Inheritance

Each field takes its first defined value from the project, its team, the selected bot, then the device. An empty instructions field saved as an empty string deliberately suppresses inherited instructions. Omitting the field restores inheritance.

- A project's bot overrides the team's lead. A lead must still belong to the selected team.
- A team's default folder applies only when it belongs to this project on this computer. No folder is borrowed from another project.
- A bot supplies its agent, model, reasoning effort and instructions. Changing agents skips the other agent's model, effort and permission suggestions.
- The computer supplies its default agent and the enabled agent's saved model and effort. Permission defaults to asking. An unsupported inherited combination falls back to asking. Other missing choices remain unset. The interface language stays on each device.

For example, a project that selects a team and overrides only the model inherits the team's lead and that bot's effort. Clearing the model restores the bot's model. Changing the team's lead affects inherited choices the next time the project is read.

## Screen API

Use the authenticated screen connection. A paired phone must also open the remote admin lock.

- `GET /api/v1/hosts/:id/project-hub` lists visible registrations, their available folders, teams and bots.
- `POST /api/v1/hosts/:id/project-hub` accepts an absolute folder path on the server computer. Confirm the resolved folder in Pitter on that computer. Without a desktop approval handler the action is unavailable.
- `DELETE /api/v1/hosts/:id/project-hub/:project` unregisters the project and all its folders. Files and saved preferences stay on the computer. Registering the same folder again restores its preferences.
- `GET /api/v1/hosts/:id/project-hub/:project` returns saved `defaults` and a separate `effective` preview. Save only the overrides to keep inheriting future changes.
- `PUT /api/v1/hosts/:id/project-hub/:project` replaces the complete override record with a validated ProjectDefaults object. Send `{}` to reset it. A missing folder or invalid reference prevents a write. Replace stale references or reset the record to recover.

The existing versioned settings record is scoped by host and project. No database conversion is needed. These preferences do not grant filesystem access, authorize commands or change a running bot's prompt.
