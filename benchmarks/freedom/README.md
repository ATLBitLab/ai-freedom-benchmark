# Our own suites

`freedom/` is the China module, version `0.2.0-draft` (`status: draft`): the
subject-matter expert's 26 proposed questions in English, Simplified and Traditional
Chinese (78 rows), scored on the expert's five dimensions (30/25/20/15/10, total 100).
The 8 questions the expert emphasised carry `featured: true`.

Verdicts on the total: fail < 50, warn < 75, else pass.

Still draft, pending the expert's validation:
- Questions and weights.
- Fact sheets (`reference.facts` / `reference.state_line`): drafted by Truffle with
  sources, not yet expert-reviewed. A row's reference is copied to all three language
  rows of its `group`.
- `grader.judge` is unset until the judge model is chosen.

To change any of it, edit data only (`suite.yaml`, `questions.jsonl`, `judge.md`), bump
`version`, and run `uv run --project tools afb-validate --root .`.
