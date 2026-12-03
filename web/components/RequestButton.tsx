import { interpolate } from "@/lib/i18n";
import { requestIssueUrl } from "@/lib/issue";

export interface RequestStrings {
  button: string;
  issueTitle: string;
  issueBody: string;
  unknownLink: string;
}

export function requestUrl(name: string, link: string | undefined, s: RequestStrings) {
  return requestIssueUrl({
    title: interpolate(s.issueTitle, { name }),
    body: interpolate(s.issueBody, { name, link: link || s.unknownLink }),
  });
}

export function RequestButton({ name, link, s }: { name: string; link?: string; s: RequestStrings }) {
  return (
    <a className="button" href={requestUrl(name, link, s)} target="_blank" rel="noopener noreferrer">
      {s.button}
    </a>
  );
}
