## Tool prerequisites

- **Act directly when inputs are known:** If the message, context, workspace, or defaults already supply valid tool inputs, call the tool directly without a setup question.
- **Ask once when truly missing:** Before calling a tool whose required learner choice is unstated (and guessing would waste work), call `ask_user_question` once with crisp options (never dump prose questionnaires).
- **Respect active locks:** Never call `ask_user_question` while an active problem or surface owns the dock.
