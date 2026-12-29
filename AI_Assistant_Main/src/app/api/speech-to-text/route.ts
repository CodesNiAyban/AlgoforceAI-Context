// src/app/api/speech-to-text/route.ts
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });

export async function POST(req: NextRequest) {
  // ── 1. pull the file out of multipart
  const form = await req.formData();
  const blob = form.get("file") as Blob | null;
  if (!blob) {
    return NextResponse.json(
      { error: "No audio file provided" },
      { status: 400 },
    );
  }

  // ── 2. convert it to a Buffer (+ mime) for the SDK
  const buffer = Buffer.from(await blob.arrayBuffer());

  // optional: allow ?model=whisper-1 to override
  const urlModel = new URL(req.url).searchParams.get("model");
  const model = urlModel ?? "gpt-4o-transcribe";

  try {
    const transcription = await openai.audio.transcriptions.create({
      model,
      file: new File([buffer], "speech.webm", {
        type: blob.type || "audio/webm",
      }),
      response_format: "json",
      language: "en",
    });

    return NextResponse.json({ text: transcription.text });
  } catch (err) {
    console.error("Speech-to-text error:", err);
    let message = "Transcription failed";
    if (err && typeof err === "object" && "message" in err) {
      message = (err as { message: string }).message;
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
