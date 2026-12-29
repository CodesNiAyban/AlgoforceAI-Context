// useStatusSocket.ts
import { useEffect, useRef, useState } from "react";

type StatusError = { account: string; type: string };

export function useStatusSocket() {
  const [chatActive, setChatActive] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    wsRef.current = new WebSocket("ws://localhost:8000/ws/status");

    wsRef.current.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === "heartbeat") {
        setChatActive(true);
        setErrors((data.errors as StatusError[]).map((e) => `${e.account}: ${e.type}`));
        setChatActive(true);
      }
    };

    wsRef.current.onclose = () => {
      setChatActive(false);
    };

    return () => {
      wsRef.current?.close();
    };
  }, []);

  return { chatActive, errors };
}
