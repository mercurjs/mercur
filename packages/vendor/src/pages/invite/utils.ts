export type InviteAuthStep = "auth" | "accept" | "relogin";

export const shouldStartInSignInMode = (invite: {
  existing_member: boolean;
  existing_identity?: boolean;
}): boolean => {
  return Boolean(invite.existing_member || invite.existing_identity);
};

export const shouldSwitchToSignInOnError = ({
  status,
  step,
  isSignInMode,
}: {
  status?: number;
  step: InviteAuthStep;
  isSignInMode: boolean;
}): boolean => {
  return status === 401 && step === "auth" && !isSignInMode;
};
