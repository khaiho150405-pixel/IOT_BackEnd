import { LinkButton } from '../../ui';

/** What a typed command returned; package HT turns it into a link to the saved conversation. */
export interface TextResult {
  transcript: string;
  reply: string;
  language: string;
  intent: string;
  /** Id of the saved turn (HT); null when it could not be saved. */
  conversationId?: string | null;
}

/** HT: link under the answer to this turn in Hội thoại (highlighted there). */
export function ConversationLinkSlot({ result }: { result: TextResult }) {
  if (!result.conversationId) return null;
  return (
    <LinkButton to={`/hoi-thoai?luot=${encodeURIComponent(result.conversationId)}`} data-testid="text-conversation-link">
      Xem lượt này trong Hội thoại
    </LinkButton>
  );
}
