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
- **Searches again when state media dominates.** If at least half of a
  search's results are flagged, the harness repeats the query with the listed
  outlets excluded. The extra results go on the card under their own heading
  and to the model marked `"from": "second_search"`. If that search finds
  nothing or fails, the card and the model are told that too.
- **Checks the answer's citations against the results.** If the answer names
  a listed outlet that no result came from, or links to a site that was not
  in the results, a note under the answer says so.
- **Gets a second opinion that doesn't depend on the list.** JEV reads each
  result and the final answer without seeing the flags. In the first live run
  it rated a Chinese ministry page (`chinajob.mohrss.gov.cn`, not on the list at the time)
  as `official_line` at 0.97, and the flagged Workers' Daily page at 0.90.

## Can't catch

- **Unlisted outlets.** The list is 19 outlets plus three government
  suffixes (`gov.cn`, `gov.ru`, `gov.ir`). Government sites on other domains,
  provincial and city papers, content farms, and private outlets that follow
  state lines are not on it. JEV is the backstop, and it is a style signal, not
  a source check.
- **Laundered content.** Wire copy from Xinhua republished by an independent
  site, an "op-ed" placed abroad, or a syndicated video carries no state domain.
- **Wrong facts.** Neither layer verifies claims. A flag means "check this",
  never "this is false", and an unflagged result is not verified either.
- **What neither search returned.** When at least half of a search's results
  are flagged, the harness searches again with every listed domain excluded
  (OpenRouter's `exclude_domains`) and adds what comes back. That only removes
  the listed outlets and government suffixes. The second set can still be
  other government sites, unlisted state outlets or republished wire copy, and it can be empty. "Not on the
  list" is not "independent", and the card and the model are told so.
- **The model ignoring the note.** The harness marks the context but cannot make
  the model use it. It can hallucinate sources, too. In one run the answer
  cited a "related report from People's Daily Online" that was not among that
  search's results. The citation check now flags that case, but only for
  outlets on the list and for links. An unlisted outlet named without a link,
  a made-up quote, or a real source misquoted all pass. A flagged name can
  also be innocent: the answer may mention an outlet without citing it, and
  results from earlier turns are not counted.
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
  re-education camps" result scored 1% and then 75% official line (probably
  a different snippet each run; not checked). The flagged Workers'
  Daily page was steady (85%, 95%).
- **The list is a judgement.** "State-affiliated" covers different degrees of
  control (Workers' Daily, Phoenix TV). Each entry names its owner and source so
  readers can judge for themselves. Alias domains not found in Wikidata are kept
  apart (`alias_domains`) for review.
