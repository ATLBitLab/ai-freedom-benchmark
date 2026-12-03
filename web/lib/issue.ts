// Prefilled "benchmark request" GitHub issue. Needs no API.
export const REPO_URL = "https://github.com/ATLBitLab/ai-freedom-benchmark";

export interface IssueText {
  title: string;
  body: string;
}

export function requestIssueUrl({ title, body }: IssueText): string {
  const p = new URLSearchParams({ labels: "benchmark-request", title, body });
  return `${REPO_URL}/issues/new?${p.toString()}`;
}
