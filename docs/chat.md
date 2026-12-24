[Türkçe](tr/chat.md)

# Chat without a computer

The hub itself can answer a chat with a model of one of your connections. No machine has to be online. On the web, desktop and phone you start one in New session by choosing "Server" as the machine. The chats are listed under "Server chats", and their menu changes the model, moves the chat to a computer, stops an answer or closes it.

A chat is a conversation of the built-in `chat` plugin. No configured plugin or adapter may use the name `chat`.

## What it does

- A message is answered by the connection and model of the chat. The whole chat is sent each time, through the same relay the machines use, with the key stored on the hub. There are no tools, commands, file access or memory folder.
- The answer is one message that grows at most every two seconds. You are notified once, when it is finished. In Telegram it arrives when it is finished. Thinking is not shown.
- Messages sent while an answer is running are answered together afterwards.
- Stop keeps the text so far. A new model is used from the next answer on.
- After a failure or a hub restart a Retry button appears. The hub never asks again by itself and never switches to another connection, because requests cost money.
- Images (png, jpeg, webp, gif, up to 5 MB) and text files (up to 200 KB) can be sent. Other files are named in a notice.
- A chat longer than 80% of the model's context (128,000 tokens when unknown) leaves out its oldest turns and says so once.
- A chat can be moved to a machine. It becomes a session there, with the history as a markdown file.
- The notices in a chat and the Retry button are written in the language of the hub (`locale` in `hub.json`).

## Actions

All are `plugin.action` with `plugin: "chat"`.

| `kind`  | `payload`                                                             |
| ------- | --------------------------------------------------------------------- |
| `start` | `{ connectionId, model, name? }`; the result carries `conversationId` |
| `stop`  | `{ conversationId }`                                                  |
| `model` | `{ conversationId, connectionId, model }`                             |
| `retry` | `{ conversationId }`                                                  |
| `move`  | `{ conversationId, machineId, cwd, provider?, accountId?, model? }`   |
| `close` | `{ conversationId }`                                                  |

The dashboard field `chat` lists the connections with their models and the open chats with their connection, model and whether an answer is running. The hub lists the models at start, when a connection is added or changed, and every six hours; a list that could not be read is asked for again after two minutes.
