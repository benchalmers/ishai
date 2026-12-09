# Agent CLI Suite (cliai)

These are my original design notes for cliai:cliai is a command line application

The core idea is that it is a simple, durable, command line ai agent suite

Everything is stored in an hconfig config area (there is no state beyond that)

I'm thinking of this as 'curl for ai agents'

the simplist command is 

```sh
cliai cat [--provider <provider>] [--model <model>] [<filename>]
```

If no filename is provided, stdin is used

All arguments, if not provided, are replaced by defaults, or (if available) config settings, accessed from config files via hconfig (this is an important behaviour for all cliai tools, a --config argument should exist to let you set an adhoc config dir.  Ideally `cliai config` will exist as a tool for setting config variables
Other commands we will want

`cliai agent` : a tool which takes in a system prompt (template?), a session id (or it generates one, or it uses the last used... all sessions are stored in config) and a filename or stdin or a string anduses it to initiate an agent loop, logging all needed output to config and using that output as input in the next session
As well as a session id, it would be useful to have a session subid for each interaction point, so we can run commands from previous points in the conversation (the sessionid should stay fixed, as I expect that to give us the best caching behaviour)

`cliai steer`: to steer an agent mid call

`cliai provider`: with subtools like `add`, `remove` that let you configure how to access a provider

Features we need:Tools (at least read, write, edit, bash and possibly explicitally cliai)
MCP support
Web-mcp support
skills support
Use of .agents folder and AGENTS.md
Ability to override as much as possible with plugins (which need to be stored and turned on/off in the config)
A ui for answering multiple choice questions raised by the agent (and an ability to not answer and to tell the agent to make its own best decision)


To the greatest extent possible, we should make these features available as additional features of cliai (so for example:

`cliai skills generate` would generate the part of the system prompt which says the skills that are available, and the contents of those skills.  `cliai skills [on|off] <skill> <session>` would turn a skill on or off for a session. `cliai skills exec` might be used to run a script provided with a skill.

)