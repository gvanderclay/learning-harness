/** Fixed user-role context, not a new learner utterance or an implicit lab choice.
 * The exact spec snapshot is preserved, including whitespace; opening never rereads it. */
export function associatedLabMaterial(lab: string, spec: string): string {
  return `The learner explicitly chose to use the lab ${lab} within this learning session. Its supplied spec, ${lab}/spec.md:\n\n${spec}`;
}
