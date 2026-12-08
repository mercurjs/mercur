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
import { useTranslation } from "react-i18next";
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
import {
  InviteAuthStep,
  shouldStartInSignInMode,
  shouldSwitchToSignInOnError,
} from "./utils";

const CreateAccountBaseSchema = z.object({
  email: z.string().email(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  password: z.string().min(1),
  repeat_password: z.string().optional(),
  existing_member: z.boolean(),
});

const CreateAccountSchema = CreateAccountBaseSchema.superRefine(
    ({ first_name, last_name, password, repeat_password, existing_member }, ctx) => {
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
        if (!repeat_password || password !== repeat_password) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: i18n.t("invite.passwordMismatch"),
            path: ["repeat_password"],
          });
        }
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
  existing_identity?: boolean;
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

const LoginLink = () => {
  const { t } = useTranslation();

  return (
    <div className="mt-8">
      <span className="text-ui-fg-muted txt-small">
        {t("invite.alreadyHaveAccount", "Already have an account?")}{" "}
        <Link
          to="/login"
          className="txt-small text-ui-fg-interactive transition-fg hover:text-ui-fg-interactive-hover focus-visible:text-ui-fg-interactive-hover font-medium outline-hidden"
        >
          {t("invite.logIn", "Log in")}
        </Link>
      </span>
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

  const hasExistingAccount = shouldStartInSignInMode(invite);
  const [isSignInMode, setIsSignInMode] = useState(hasExistingAccount);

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
      existing_member: hasExistingAccount,
    },
  });

  const switchToSignInMode = () => {
    setIsSignInMode(true);
    form.setValue("existing_member", true);
    form.clearErrors(["first_name", "last_name", "repeat_password", "root"]);
  };

  const switchToRegisterMode = () => {
    setIsSignInMode(false);
    form.setValue("existing_member", false);
    form.clearErrors(["root"]);
  };

  const { mutateAsync: signUp, isPending: isCreatingAuthUser } =
    useSignUpForInvite();

  const { mutateAsync: signIn, isPending: isSigningIn } =
    useSignInForInvite();

  const { mutateAsync: acceptInvite, isPending: isAcceptingInvite } =
    useAcceptInvite();

  const handleSubmit = form.handleSubmit(async (data) => {
    let step: InviteAuthStep = "auth";
    try {
      const { token: authToken } = isSignInMode
        ? await signIn({
            email: data.email,
            password: data.password,
          })
        : await signUp({
            email: data.email,
            password: data.password,
          });

      step = "accept";
      await acceptInvite({
        invite_token: token,
        auth_token: authToken,
        first_name: isSignInMode ? undefined : data.first_name,
        last_name: isSignInMode ? undefined : data.last_name,
        additional_data: data.additional_data,
      });

      step = "relogin";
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
          if (
            shouldSwitchToSignInOnError({
              status: error.status,
              step,
              isSignInMode,
            })
          ) {
            switchToSignInMode();
          }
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
        {isSignInMode
          ? t("invite.existingMemberHint")
          : t("invite.hint")}
      </Text>
      <Form {...form}>
        <form onSubmit={handleSubmit} className="flex w-full flex-col gap-y-6">
          <div className="flex flex-col gap-y-4">
            {!isSignInMode && (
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
                      autoComplete={
                        isSignInMode ? "current-password" : "new-password"
                      }
                      type="password"
                      {...field}
                    />
                  </Form.Control>
                </Form.Item>
              )}
            />
            {!isSignInMode && (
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
      {!isSignInMode ? (
        <div className="mt-8">
          <span className="text-ui-fg-muted txt-small">
            {t("invite.alreadyHaveAccount", "Already have an account?")}{" "}
            <button
              type="button"
              onClick={switchToSignInMode}
              className="txt-small text-ui-fg-interactive transition-fg hover:text-ui-fg-interactive-hover focus-visible:text-ui-fg-interactive-hover font-medium outline-hidden"
            >
              {t("invite.signIn", "Sign in")}
            </button>
          </span>
        </div>
      ) : (
        !hasExistingAccount && (
          <div className="mt-8">
            <button
              type="button"
              onClick={switchToRegisterMode}
              className="txt-small text-ui-fg-interactive transition-fg hover:text-ui-fg-interactive-hover focus-visible:text-ui-fg-interactive-hover font-medium outline-hidden"
            >
              {t("invite.createAccount", "Create account")}
            </button>
          </div>
        )
      )}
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
