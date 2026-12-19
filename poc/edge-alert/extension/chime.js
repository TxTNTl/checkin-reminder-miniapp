export async function playChime(audio) {
  try {
    await audio.play();
    return "played";
  } catch (error) {
    return error.name === "NotAllowedError" ? "blocked" : "error";
  }
}
