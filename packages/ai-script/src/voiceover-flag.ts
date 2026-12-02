/** `generate --render` makes a voice-over (Piper) unless `--no-voiceover` is given. */
export function voiceoverEnabled(values: { 'no-voiceover'?: boolean | undefined }): boolean {
  return values['no-voiceover'] !== true;
}
