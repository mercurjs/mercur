import {
  Alert,
  Button,
  Heading,
  Hint,
  Input,
  Text,
  toast,
} from "@medusajs/ui";
import i18n from "i18next";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { decodeToken } from "react-jwt";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import * as z from "zod";

import {
  FormExtensionZone,
  useExtendableForm,
} from "@mercurjs/dashboard-shared";

import { Form } from "@components/common/form";
import AvatarBox from "@components/common/logo-box/avatar-box";
import { useSignInForInvite, useSignUpForInvite } from "@hooks/api/auth";
import { useAcceptInvite } from "@hooks/api/invites";
import { assetUrl } from "@/utils/asset-url";
import { useSelectSeller } from "@hooks/api";
import { isFetchError } from "@lib/is-fetch-error";
import { sdk, setAuthToken } from "@lib/client";

const CreateAccountBaseSchema = z.object({
  email: z.string().email(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  password: z.string().min(1),
  repeat_password: z.string().optional(),
  existing_member: z.boolean(),
  sign_in: z.boolean(),
});

const CreateAccountSchema = CreateAccountBaseSchema.superRefine(
    ({ first_name, last_name, password, repeat_password, existing_member, sign_in }, ctx) => {
      if (!existing_member) {
        if (!first_name || first_name.trim().length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: i18n.t("register.validation.firstNameRequired"),
            path: ["first_name"],
          });
        }
        if (!last_name || last_name.trim().length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: i18n.t("register.validation.lastNameRequired"),
            path: ["last_name"],
          });
        }
      }
      if (!sign_in && (!repeat_password || password !== repeat_password)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: i18n.t("invite.passwordMismatch"),
          path: ["repeat_password"],
        });
      }
    },
  );

type DecodedInvite = {
  id: string;
  jti: any;
  exp: string;
  iat: number;
  email: string;
  seller_name: string;
  existing_member: boolean;
};

export const Invite = () => {
  const [searchParams] = useSearchParams();
  const [success, setSuccess] = useState(false);

  const token = searchParams.get("token");
  const invite: DecodedInvite | null = token ? decodeToken(token) : null;
  const isValidInvite = invite && validateDecodedInvite(invite);

  return (
    <div className="flex h-dvh w-dvw overflow-hidden">
      <div className="flex w-full flex-col lg:w-[584px] lg:shrink-0 h-full bg-ui-bg-base border-r border-ui-border-base overflow-y-auto">
        <AnimatePresence mode="wait">
          {success && invite ? (
            <motion.div
              key="success"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.2 }}
              className="flex flex-1 flex-col items-center justify-center p-8 lg:px-14"
            >
              <SuccessView sellerName={invite.seller_name} />
            </motion.div>
          ) : (
            <motion.div
              key="form"
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.4, ease: "easeInOut" }}
              className="flex flex-1 flex-col p-8 lg:px-14 lg:py-12"
            >
              <AvatarBox />
              <div className="mt-8 w-full">
                {isValidInvite ? (
                  <CreateView
                    token={token!}
                    invite={invite}
                    onSuccess={() => setSuccess(true)}
                  />
                ) : (
                  <InvalidView />
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="hidden lg:flex flex-1 relative overflow-hidden">
        <img
          src={assetUrl("/onboarding/illustration.svg")}
          alt=""
          className="h-full w-full object-cover"
        />
      </div>
    </div>
  );
};

const SuccessView = ({ sellerName }: { sellerName: string }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mutateAsync: selectSeller } = useSelectSeller();
  const hasRedirected = useRef(false);

  useEffect(() => {
    if (hasRedirected.current) return;
    hasRedirected.current = true;

    const redirect = async () => {
      await new Promise((r) => setTimeout(r, 2500));

      try {
        const { seller_members } = await sdk.vendor.sellers.query({});
        if (seller_members?.length === 1) {
          await selectSeller({ seller_id: seller_members[0].seller.id });
          navigate("/", { replace: true });
          return;
        }
      } catch {
        // Fall through
      }

      navigate("/store-select", { replace: true });
    };

    redirect();
  }, [navigate, selectSeller]);

  return (
    <div className="flex flex-col items-center text-center">
      <AvatarBox checked />
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.6 }}
      >
        <Heading>
          {t("invite.successTitle", { name: sellerName })}
        </Heading>
        <Text size="small" className="text-ui-fg-subtle mt-1">
          {t("invite.successHint")}
        </Text>
      </motion.div>
    </div>
  );
};

const LINK_CLASS_NAME =
  "txt-small text-ui-fg-interactive transition-fg hover:text-ui-fg-interactive-hover focus-visible:text-ui-fg-interactive-hover font-medium outline-hidden";

const LoginLink = () => {
  const { t } = useTranslation();

  return (
    <div className="mt-8">
      <span className="text-ui-fg-muted txt-small">
        {t("invite.alreadyHaveAccount", "Already have an account?")}{" "}
        <Link to="/login" className={LINK_CLASS_NAME}>
          {t("invite.logIn", "Log in")}
        </Link>
      </span>
    </div>
  );
};

const AuthModeSwitch = ({
  signIn,
  canCreateAccount,
  onChange,
}: {
  signIn: boolean;
  canCreateAccount: boolean;
  onChange: (signIn: boolean) => void;
}) => {
  const { t } = useTranslation();

  if (!signIn) {
    return (
      <div className="mt-8">
        <span className="text-ui-fg-muted txt-small">
          {t("invite.alreadyHaveAccount")}{" "}
          <button
            type="button"
            onClick={() => onChange(true)}
            className={LINK_CLASS_NAME}
            data-testid="invite-sign-in-button"
          >
            {t("invite.logIn")}
          </button>
        </span>
      </div>
    );
  }

  return (
    <div className="mt-8 flex flex-col gap-y-2">
      <span className="text-ui-fg-muted txt-small">
        <Trans
          t={t}
          i18nKey="login.forgotPassword"
          components={[
            <Link
              key="reset-password-link"
              to="/reset-password"
              className={LINK_CLASS_NAME}
              data-testid="invite-reset-password-link"
            />,
          ]}
        />
      </span>
      {canCreateAccount && (
        <span className="text-ui-fg-muted txt-small">
          <button
            type="button"
            onClick={() => onChange(false)}
            className={LINK_CLASS_NAME}
            data-testid="invite-create-account-button"
          >
            {t("invite.createAccount")}
          </button>
        </span>
      )}
    </div>
  );
};

const InvalidView = () => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col">
      <Heading>{t("invite.invalidTokenTitle")}</Heading>
      <Text size="small" className="text-ui-fg-subtle mt-1">
        {t("invite.invalidTokenHint")}
      </Text>
      <LoginLink />
    </div>
  );
};

const CreateView = ({
  token,
  invite,
  onSuccess,
}: {
  token: string;
  invite: DecodedInvite;
  onSuccess: () => void;
}) => {
  const { t } = useTranslation();
  const [invalid, setInvalid] = useState(false);

  const form = useExtendableForm({
    // Refined schemas are merged by intersection inside useExtendableForm.
    schema: CreateAccountSchema as unknown as typeof CreateAccountBaseSchema,
    model: "member",
    zone: "invite",
    defaultValues: {
      email: invite.email || "",
      first_name: "",
      last_name: "",
      password: "",
      repeat_password: "",
      existing_member: invite.existing_member,
      sign_in: invite.existing_member,
    },
  });

  const signInMode = form.watch("sign_in");

  const { mutateAsync: signUp, isPending: isCreatingAuthUser } =
    useSignUpForInvite();

  const { mutateAsync: signIn, isPending: isSigningIn } =
    useSignInForInvite();

  const { mutateAsync: acceptInvite, isPending: isAcceptingInvite } =
    useAcceptInvite();

  const setSignInMode = (signIn: boolean) => {
    form.setValue("sign_in", signIn);
    form.clearErrors();
  };

  const authenticate = async (credentials: { email: string; password: string }) => {
    if (signInMode) {
      return signIn(credentials);
    }

    try {
      return await signUp(credentials);
    } catch (error) {
      if (!isFetchError(error) || error.status !== 401) {
        throw error;
      }
    }

    try {
      return await signIn(credentials);
    } catch (error) {
      if (!isFetchError(error) || error.status !== 401) {
        throw error;
      }
      setSignInMode(true);
      form.setError("root", {
        type: "manual",
        message: t("invite.existingAccount"),
      });
      return null;
    }
  };

  const handleSubmit = form.handleSubmit(async (data) => {
    try {
      const auth = await authenticate({
        email: data.email,
        password: data.password,
      });

      if (!auth) {
        return;
      }

      await acceptInvite({
        invite_token: token,
        auth_token: auth.token,
        first_name: data.first_name || undefined,
        last_name: data.last_name || undefined,
        additional_data: data.additional_data,
      });

      // Re-login to get a fresh token with updated actor_id
      const { token: freshToken } = await signIn({
        email: data.email,
        password: data.password,
      });

      setAuthToken(freshToken);

      toast.success(t("invite.toast.accepted"));
      onSuccess();
    } catch (error) {
      if (isFetchError(error)) {
        if (error.status === 401) {
          form.setError("root", {
            type: "manual",
            message: t("errors.invalidCredentials"),
          });
          return;
        }

        if (error.status === 400) {
          form.setError("root", {
            type: "manual",
            message: t("invite.invalidInvite"),
          });
          setInvalid(true);
          return;
        }
      }

      form.setError("root", {
        type: "manual",
        message: t("errors.serverError"),
      });
    }
  });

  const serverError = form.formState.errors.root?.message;
  const validationError =
    form.formState.errors.email?.message ||
    form.formState.errors.password?.message ||
    form.formState.errors.repeat_password?.message;

  return (
    <div className="flex w-full flex-col">
      <Heading>
        {t("invite.title", {
          name: invite.seller_name,
        })}
      </Heading>
      <Text size="small" className="text-ui-fg-subtle mt-1 mb-6">
        {signInMode
          ? t("invite.existingMemberHint")
          : t("invite.hint")}
      </Text>
      <Form {...form}>
        <form onSubmit={handleSubmit} className="flex w-full flex-col gap-y-6">
          <div className="flex flex-col gap-y-4">
            {!invite.existing_member && (
              <>
                <Form.Field
                  control={form.control}
                  name="first_name"
                  render={({ field }) => (
                    <Form.Item>
                      <Form.Label>{t("register.firstName")}</Form.Label>
                      <Form.Control>
                        <Input autoComplete="given-name" {...field} />
                      </Form.Control>
                      <Form.ErrorMessage />
                    </Form.Item>
                  )}
                />
                <Form.Field
                  control={form.control}
                  name="last_name"
                  render={({ field }) => (
                    <Form.Item>
                      <Form.Label>{t("register.lastName")}</Form.Label>
                      <Form.Control>
                        <Input autoComplete="family-name" {...field} />
                      </Form.Control>
                      <Form.ErrorMessage />
                    </Form.Item>
                  )}
                />
              </>
            )}
            <Form.Field
              control={form.control}
              name="password"
              render={({ field }) => (
                <Form.Item>
                  <Form.Label>{t("fields.password")}</Form.Label>
                  <Form.Control>
                    <Input
                      autoComplete={signInMode ? "current-password" : "new-password"}
                      type="password"
                      {...field}
                    />
                  </Form.Control>
                </Form.Item>
              )}
            />
            {!signInMode && (
              <Form.Field
                control={form.control}
                name="repeat_password"
                render={({ field }) => (
                  <Form.Item>
                    <Form.Label>{t("fields.repeatPassword")}</Form.Label>
                    <Form.Control>
                      <Input
                        autoComplete="off"
                        type="password"
                        {...field}
                      />
                    </Form.Control>
                  </Form.Item>
                )}
              />
            )}
            <FormExtensionZone
              model="member"
              zone="invite"
              control={form.control}
            />
            {validationError && (
              <Hint className="inline-flex" variant="error">
                {validationError}
              </Hint>
            )}
            {serverError && (
              <Alert
                className="bg-ui-bg-base items-center p-2"
                dismissible
                variant="error"
              >
                {serverError}
              </Alert>
            )}
          </div>
          <Button
            className="w-full"
            type="submit"
            isLoading={isCreatingAuthUser || isSigningIn || isAcceptingInvite}
            disabled={invalid}
          >
            {t("actions.continue")}
          </Button>
        </form>
      </Form>
      <AuthModeSwitch
        signIn={signInMode}
        canCreateAccount={!invite.existing_member}
        onChange={setSignInMode}
      />
    </div>
  );
};

const InviteSchema = z.object({
  id: z.string(),
  jti: z.string(),
  exp: z.number(),
  iat: z.number(),
});

const validateDecodedInvite = (decoded: any): decoded is DecodedInvite => {
  return InviteSchema.safeParse(decoded).success;
};
