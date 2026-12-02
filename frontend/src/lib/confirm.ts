import { create } from "zustand";

// A yes/no question in the app's own dialog (ConfirmHost), in place of the
// browser's confirm(). confirmDialog resolves true for the confirm button,
// and false for the other one, Escape, or a newer question replacing it.
export type Question = {
  title: string;
  message: string;
  confirmText: string;
  cancelText?: string;
  // The confirm button is red: the action destroys something
  danger?: boolean;
};

type Asked = Question & { id: number; resolve: (ok: boolean) => void };

export const useQuestion = create<{ asked: Asked | null }>(() => ({
  asked: null,
}));

let nextId = 0;
export const confirmDialog = (question: Question) =>
  new Promise<boolean>((resolve) => {
    useQuestion.getState().asked?.resolve(false);
    useQuestion.setState({ asked: { ...question, id: nextId++, resolve } });
  });

// Answers no to the question on screen, if any
export const dismiss = () => {
  const { asked } = useQuestion.getState();
  if (asked) answer(asked.id, false);
};

// Answers the question on screen; a late answer to a replaced one is ignored
export const answer = (id: number, ok: boolean) => {
  const { asked } = useQuestion.getState();
  if (asked?.id !== id) return;
  useQuestion.setState({ asked: null });
  asked.resolve(ok);
};
