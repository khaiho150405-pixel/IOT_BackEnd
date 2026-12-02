/** What a typed command returned; package HT turns it into a link to the saved conversation. */
export interface TextResult {
  transcript: string;
  reply: string;
  language: string;
  intent: string;
}

/** Reserved place under the answer for the link to the conversation turn (HT fills it in). */
export function ConversationLinkSlot(_props: { result: TextResult }) {
  return null;
}
