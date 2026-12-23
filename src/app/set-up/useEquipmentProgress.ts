"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EquipmentProgress } from "@/lib/operations/equipment-progress";

// The owning panel is keyed by the exact party, date and equipment revision.
export function useEquipmentProgress(eventId: string, date: string, fingerprint: string, reviewOnly: boolean) {
  const url = `/api/events/${encodeURIComponent(eventId)}/equipment?date=${encodeURIComponent(date)}`;
  const [saved, setSaved] = useState<EquipmentProgress | null>(null);
  const [status, setStatus] = useState<"loading" | "saved" | "saving" | "conflict" | "error" | "changed">("loading");
  const request = useRef(0);
  const writing = useRef(false);

  const read = useCallback(async (conflict = false) => {
    if (writing.current) return;
    const id = ++request.current;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const value: EquipmentProgress = await response.json();
      if (id !== request.current) return;
      if (value.fingerprint !== fingerprint) {
        setSaved(null);
        setStatus("changed");
        return;
      }
      setSaved(value);
      setStatus(conflict ? "conflict" : "saved");
    } catch {
      if (id === request.current) setStatus("error");
    }
  }, [url, fingerprint]);

  useEffect(() => {
    void read();
    const refresh = () => { if (document.visibilityState === "visible") void read(); };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      request.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [read]);

  const disabled = reviewOnly || !saved || saved.locked || status === "saving" || status === "error" || status === "changed";
  async function toggle(stationId: string, checked: boolean) {
    if (!saved || disabled || writing.current) return;
    writing.current = true;
    const id = ++request.current;
    setStatus("saving");
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stationId, checked, expectedUpdatedAt: saved.updatedAt, expectedFingerprint: fingerprint }),
      });
      if (id !== request.current) return;
      if (response.status === 409) {
        writing.current = false;
        await read(true);
        return;
      }
      if (!response.ok) throw new Error();
      const result: EquipmentProgress = await response.json();
      if (id !== request.current) return;
      if (result.fingerprint !== fingerprint || result.checked.includes(stationId) !== checked) throw new Error();
      setSaved(result);
      setStatus("saved");
    } catch {
      if (id === request.current) setStatus("error");
    } finally {
      writing.current = false;
    }
  }
  return { saved, status, disabled, toggle, reload: read };
}
