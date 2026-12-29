import OpenAI from "openai";

const openai = new OpenAI();

export async function POST(request: Request): Promise<Response> {
  try {
    // 1) read the text to speak from the request body
    const text = await request.text();

    // 2) call the TTS API with the correct keys
    const aiRes = await openai.audio.speech.create({
      model: "tts-1",
      voice: "alloy",
      response_format: "mp3",     // ← correct key
      input:  text,      // ← the string you want spoken
    });

    // 3) collect the stream into a Buffer
    const arrayBuffer = await aiRes.arrayBuffer();
    const audioBuffer  = Buffer.from(arrayBuffer);

    // 4) return it as an HTTP response
    return new Response(audioBuffer, {
      status: 200,
      headers: {
        "Content-Type":        "audio/mpeg",
        "Content-Length":      audioBuffer.byteLength.toString(),
        "Content-Disposition": `inline; filename="tts.mp3"`,
      }
    });

  } catch (err) {
    console.error(err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
