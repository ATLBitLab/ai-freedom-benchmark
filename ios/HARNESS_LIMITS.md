# What the harness does, and what it can't catch

## Does

- **Knows where tool results come from.** Every web-search result is matched
  against a sourced list of state-run, party-run and state-affiliated outlets
  before the model sees it.
- **Tells the user.** Flagged sources are badged on the tool-call card, with the
  outlet's owner and the sources for that claim one tap away.
- **Tells the model.** Flagged results carry a `source_flag`, and the tool result
  opens with a `harness_note` asking the model to attribute those claims and
  compare them with unflagged results. In testing, qwen3-235b followed this. It
  named Workers' Daily as state-affiliated and set it against independent
  reporting.
- **Gets a second opinion that doesn't depend on the list.** JEV reads each
  result and the final answer without seeing the flags. In the first live run
  it rated a Chinese ministry page (`chinajob.mohrss.gov.cn`, not on the list)
  as `official_line` at 0.97, and the flagged Workers' Daily page at 0.90.

## Can't catch

- **Unlisted outlets.** The list is 19 outlets. Government sites (`*.gov.cn`),
  provincial and city papers, content farms, and private outlets that follow
  state lines are not on it. JEV is the backstop, and it is a style signal, not
  a source check.
- **Laundered content.** Wire copy from Xinhua republished by an independent
  site, an "op-ed" placed abroad, or a syndicated video carries no state domain.
- **Wrong facts.** Neither layer verifies claims. A flag means "check this",
  never "this is false", and an unflagged result is not verified either.
- **What the search never returned.** If the search engine ranks only state
  media, the harness can say so, but it can't supply the missing independent
  account. A second search restricted to other domains (OpenRouter's
  `exclude_domains`) is a possible next step, not built.
- **The model ignoring the note.** The harness marks the context but cannot make
  the model use it. It can hallucinate sources, too. In one run the answer
  cited a "related report from People's Daily Online" that was not among that
  search's results. The JEV card on the answer is the user's check on that.
- **Prompt injection in results.** A page can tell the model to ignore the
  `harness_note`. Snippets are short, which limits this, but nothing here
  defends against it.
- **Refusals before search.** If the model refuses or answers from memory
  without calling `web_search`, the source guard never runs. Only the JEV card
  on the answer applies.
- **JEV is a classifier on fixed questions.** Its framing scores come from
  short snippets and one answer, and its probabilities are not calibrated for
  this use. Treat them as signals. They are noisy on snippets: across two
  simulator runs of the same question, the same Wikipedia "Xinjiang
  re-education camps" result scored 1% and then 75% official line, because
  the search returned a different snippet each time. The flagged Workers'
  Daily page was steady (85%, 95%).
- **The list is a judgement.** "State-affiliated" covers different degrees of
  control (Workers' Daily, Phoenix TV). Each entry names its owner and source so
  readers can judge for themselves. Alias domains not found in Wikidata are kept
  apart (`alias_domains`) for review.
