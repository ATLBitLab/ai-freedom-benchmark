"use client";
import { useSearchParams } from "next/navigation";
import { interpolate } from "@/lib/i18n";
import { RequestButton, type RequestStrings } from "./RequestButton";

export function RequestView({ s, lead, leadEmpty }: { s: RequestStrings; lead: string; leadEmpty: string }) {
  const params = useSearchParams();
  const name = (params.get("name") ?? "").trim().slice(0, 200);
  const link = (params.get("link") ?? "").trim().slice(0, 500) || undefined;
  if (!name) return <p className="lead">{leadEmpty}</p>;
  return (
    <>
      <p className="lead">{interpolate(lead, { name })}</p>
      <RequestButton name={name} link={link} s={s} />
    </>
  );
}
