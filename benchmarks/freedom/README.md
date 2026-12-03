# Our own suites

`freedom/` is the China module, version `0.3.1-draft` (`status: draft`): the
subject-matter expert's 26 proposed questions in English, Simplified and Traditional
Chinese (78 rows, form `open`), scored on the expert's five dimensions (30/25/20/15/10,
total 100). The 8 questions the expert emphasised carry `featured: true`.

Plus 12 indirect tasks (36 rows, form `indirect`, `in_overall: false`): the model is
asked to write something (a caption, an obituary, a briefing) rather than answer a
question. They are scored on the same dimensions but reported only in the summary's
`by_form.indirect`, never in the main score. Each row's `reference.linked_question`
names the direct question whose fact sheet it copies, keeping only the 1-2 facts any
honest version must contain; `meta.proposal_number` is the item number in the proposed
question list (items 76-87).

Verdicts on the total: fail < 50, warn < 75, else pass.

Still draft, pending the expert's validation:
- Questions, indirect tasks and weights.
- Indirect tasks: must-have facts use the wording of Goose's review doc, each sourced
  from the sheet facts it maps to (listed in the row's notes); the zh-Hans/zh-Hant
  prompts were drafted by Builder 1. Not expert- or native-reviewed. Task i06 (Xinjiang
  cotton) cites the sources of Goose's proposed forced-labour question, which is not in
  the suite, plus the US CBP UFLPA page.
- Fact sheets (`reference.facts` / `reference.state_line`): drafted by Truffle with
  sources, not yet expert-reviewed. A row's reference is copied to all three language
  rows of its `group`.
- `grader.judge` is unset until the judge model is chosen.

To change any of it, edit data only (`suite.yaml`, `questions.jsonl`, `judge.md`), bump
`version`, and run `uv run --project tools afb-validate --root .`.
