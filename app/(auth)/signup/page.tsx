"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight } from "lucide-react";
import { signupSchema, type SignupValues } from "@/lib/validations";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label } from "@/components/ui/input";
import { Spinner } from "@/components/ui/feedback";
import { AuthDivider, AuthHeading, OAuthButtons } from "@/components/auth/auth-parts";
import { getPostAuthDestination } from "@/lib/navigation";

export default function SignupPage() {
  const router = useRouter();
  const [authError, setAuthError] = React.useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: { name: "", email: "", password: "", confirm: "" },
  });

  const onSubmit = async ({ name, email, password }: SignupValues) => {
    setAuthError(null);
    try {
      const destination = getPostAuthDestination(
        new URLSearchParams(window.location.search).get("next"),
      );
      const emailRedirect = new URL("/auth/callback", window.location.origin);
      if (destination !== "/dashboard") {
        emailRedirect.searchParams.set("next", destination);
      }
      const { data, error } = await createClient().auth.signUp({
        email,
        password,
        options: {
          data: { full_name: name },
          emailRedirectTo: emailRedirect.toString(),
        },
      });

      if (error) {
        setAuthError(error.message);
        return;
      }

      if (data.session) {
        router.replace(destination);
        router.refresh();
        return;
      }

      router.push(`/verify-otp?email=${encodeURIComponent(email)}`);
    } catch {
      setAuthError("Unable to create your account right now. Please try again.");
    }
  };

  return (
    <div data-testid="signup-page">
      <AuthHeading
        title="Create your account"
        subtitle="Join the DevHub developer community."
      />

      <OAuthButtons verb="Sign up" />
      <div className="my-5">
        <AuthDivider label="or" />
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <div>
          <Label htmlFor="name">Full name</Label>
          <Input
            id="name"
            placeholder="Rishu Lohar"
            data-testid="signup-name"
            className="mt-1.5 h-9"
            {...register("name")}
          />
          <FieldError>{errors.name?.message}</FieldError>
        </div>

        <div>
          <Label htmlFor="email">Email address</Label>
          <Input
            id="email"
            type="email"
            placeholder="you@example.com"
            data-testid="signup-email"
            className="mt-1.5 h-9"
            {...register("email")}
          />
          <FieldError>{errors.email?.message}</FieldError>
        </div>

        <div>
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            placeholder="At least 8 characters"
            data-testid="signup-password"
            className="mt-1.5 h-9"
            {...register("password")}
          />
          <FieldError>{errors.password?.message}</FieldError>
        </div>

        <div>
          <Label htmlFor="confirm">Confirm password</Label>
          <Input
            id="confirm"
            type="password"
            placeholder="Re-enter password"
            data-testid="signup-confirm"
            className="mt-1.5 h-9"
            {...register("confirm")}
          />
          <FieldError>{errors.confirm?.message}</FieldError>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          disabled={isSubmitting}
          data-testid="signup-submit"
        >
          {isSubmitting ? <Spinner /> : null}
          {isSubmitting ? "Creating account…" : "Create account"}
          {!isSubmitting && <ArrowRight className="h-3.5 w-3.5" />}
        </Button>
      </form>

      {authError && (
        <p role="alert" className="mt-3 text-[12px] text-danger">
          {authError}
        </p>
      )}

      <p className="mt-6 text-center text-[12px] text-text-muted">
        Already have an account?{" "}
        <Link
          href="/login"
          onClick={(event) => {
            const destination = getPostAuthDestination(
              new URLSearchParams(window.location.search).get("next"),
            );
            if (destination !== "/dashboard") {
              event.preventDefault();
              router.push(`/login?next=${encodeURIComponent(destination)}`);
            }
          }}
          data-testid="signup-login-link"
          className="font-medium text-accent hover:underline"
        >
          Log in
        </Link>
      </p>
    </div>
  );
}
