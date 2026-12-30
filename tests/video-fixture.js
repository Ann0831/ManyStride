import fs from "node:fs/promises";

export async function writeTestVideo(page, file) {
  // Make a silent clip in the test browser without any private recordings.
  const bytes = await page.evaluate(async () => {
    if (!MediaRecorder.isTypeSupported("video/mp4")) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType: "video/mp4" });
    const output = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => resolve(event.data);
      recorder.onerror = (event) => reject(event.error);
    });
    recorder.start();
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = i % 2 ? "navy" : "blue";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    recorder.stop();
    const blob = await output;
    stream.getTracks().forEach((track) => track.stop());
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  if (!bytes) return false;
  await fs.writeFile(file, Buffer.from(bytes));
  return true;
}
