"use client";

import { useEffect, useRef, useState } from "react";
import type { EventFoodDelivery } from "@/lib/gotab/delivery";

export function useAddOnHistory(id?: number, kitchenId?: string) {
  const [history, setHistory] = useState<{ eventId: number; kitchenId: string; deliveries: EventFoodDelivery[] } | null>(null);
  const [error, setError] = useState("");
  const historySequence = useRef(0);
  useEffect(() => {
    if (!id || !kitchenId) return;
    let active = true;
    let controller: AbortController | null = null;
    setError("");
    const load = async () => {
      if (!active || controller || !navigator.onLine || document.visibilityState !== "visible") return;
      const requestController = new AbortController();
      controller = requestController;
      const sequence = ++historySequence.current;
      try {
        const response = await fetch(`/api/kitchen/events/${encodeURIComponent(kitchenId)}/food-delivery`, {
          cache: "no-store", signal: requestController.signal,
        });
        const body = await response.json();
        if (!active || requestController.signal.aborted || sequence !== historySequence.current) return;
        if (!response.ok || !Array.isArray(body.deliveries)) throw new Error(body.error || "Request history unavailable.");
        setHistory({ eventId: id, kitchenId, deliveries: body.deliveries });
        setError("");
      } catch (cause) {
        if (active && !requestController.signal.aborted && sequence === historySequence.current) {
          setError(cause instanceof Error ? cause.message : "Request history unavailable.");
        }
      } finally {
        if (controller === requestController) controller = null;
      }
    };
    void load();
    const timer = window.setInterval(load, 15_000);
    window.addEventListener("focus", load);
    window.addEventListener("online", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener("online", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [id, kitchenId]);
  return {
    deliveries: history && history.eventId === id && history.kitchenId === kitchenId ? history.deliveries : null,
    error,
  };
}
