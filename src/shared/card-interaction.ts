export type QuestionItem = {
  id: string;
  question: string;
  detail?: string;
  options?: { label: string; description?: string }[];
  multiSelect?: boolean;
  intent?: {
    kind: 'approval' | 'plan-review';
    approve?: boolean;
    reject?: boolean;
    remember?: boolean;
    subject?: string;
    display?: string;
  };
};

export type QuestionAnswer = { answers: { id: string; selected: string[]; custom?: string }[] };

export type CardInteraction = { key: string; sessionId: string } & (
  | { kind: 'approval'; toolName: string; reason?: string; callId?: string }
  | { kind: 'question'; questions: readonly QuestionItem[]; callId?: string }
);

export type CardDecision =
  { kind: 'approval'; value: 'allowed-once' | 'rejected' } | { kind: 'question'; value: QuestionAnswer };

export type InteractionCommand = { id: string; expiresAt: number; target: CardInteraction; decision: CardDecision };
export type InteractionReceipt = { id: string; ok: boolean };
