# Reviewing work from chat

Send either command below as its own message to one bot. A direct conversation is the simplest place to try it. Open the request on the desktop or a paired phone and check the action and target before deciding. You can leave the thread and return through the approval inbox.

- `/render-video bookshop` makes a review copy of a project previously rendered in Videos. Use the folder name that contains the episode file. If more than one episode matches, open Videos and select the project there. The chat command requires an idle video engine. It uses the project's default inputs, makes a new MP4 and never publishes it. Watch progress in the thread, choose **Cancel render** to stop it, or choose **Download** when it finishes.
- `/paper-trade buy DEMO 3 12.30` previews a simulated purchase of three units for a total of 36.90. Use `sell` for a simulated sale. Enter a positive quantity and a positive price, each with up to eight decimal places. The simulation calculates the amount using only these inputs and rounds it to eight decimal places. Approved simulations also appear in the order history in **Trading**, where you can enter simulated orders directly. The screen also shows the quantity held and the average purchase price for each symbol. A sale beyond the quantity held is refused, both when it is requested and after approval. For pairs written as `KRW-BTC` (Upbit) or `BTCUSDT` (Binance), the screen shows the public current price and the profit or loss before fees and taxes. Only the pair names are sent to the exchange. It has no broker, account or live order mode.

## How to trace a result

| Request | Link from the original message | Decision and outcome |
| --- | --- | --- |
| Ask for a code review through a workflow | The channel run identifies the bot and points to the workflow through `flow.runId`. The workflow run keeps its `ticketId` when one exists. | The `agent.review` step reports back to the thread through the existing workflow updates. A later Git operation or pull request has its own permission check. |
| Render a review copy | The approval carries `channelRunId`. The channel run saves `videoJobId` once the engine accepts the job. | The approval covers one project and the contents of its episode JSON. A changed episode requires a new request. The thread follows `video.changed` and reports completion only when there is an MP4. |
| Simulate a trade | The approval carries `channelRunId`. The reply references the same run and thread. | Approval covers one side, symbol, quantity and price. The reply records the simulated amount in chat, and the order history keeps the same order under the run ID. No order is sent. |

The two commands run locally without an agent session. Approval uses the existing device-bound preview and decision. The server checks the operation, message, thread, bot and action details. A decision is consumed once. Resending the same message ID cannot start another job. Reconnecting restores pending requests through `approvals.changed`. After ten minutes, rejection or a server restart, send a new request if needed.

Push notifications carry an approval reference. Open the paired app to read the details. Commands and replies are ordinary chat history and follow its sync settings. Keep private account details out of chat. The thread requests a temporary download URL only when you choose **Download**. It never saves that URL or a decision token in the conversation.

## Client and CLI compatibility

Both added references are optional. Clients that ignore them can use the existing approval inbox and read the text reply. Open Videos for progress and files on clients without inline video controls. The local CLI can follow the same job with `pitter video jobs`, `pitter video show <id>` or `pitter video wait <id>`, and stop it with `pitter video cancel <id>`. The CLI shows local output paths. `pitter trade list` shows the simulated order history, and `pitter trade holdings` shows what is still held. The CLI cannot grant an approval or submit a simulated trade.
