"use client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Icons } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import * as Clerk from "@clerk/elements/common";
import * as SignIn from "@clerk/elements/sign-in";
import Link from "next/link";
import { SiFacebook } from "react-icons/si";

export default function SignInPage() {
  return (
    <SignIn.Root>
      <Clerk.Loading>
        {(isGlobalLoading) => (
          <>
            {/* ──────────────── START STEP */}
            <SignIn.Step name="start">
              <Card className="w-full sm:w-96">
                <CardHeader>
                  <CardTitle>
                    <div className="mt-3 mb-2 flex items-center justify-center">
                      Sign in to{" "}
                      <p className={cn("ml-1 font-bold text-yellow-500")}>
                        <span className="text-foreground mr-[0.5px]">AlgoForce</span>
                        <span className="bg-primary rounded-md px-1 py-1 text-black">
                          AI
                        </span>
                      </p>
                    </div>
                  </CardTitle>
                  <CardDescription className="flex items-center justify-center">
                    Welcome back! Please sign in to continue
                  </CardDescription>
                </CardHeader>

                <CardContent className="grid gap-y-4">
                  {/* Social providers */}
                  <div className="grid grid-cols-4 gap-4">
                    {/* GitHub */}
                    <Clerk.Connection name="github" asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        type="button"
                        disabled={isGlobalLoading}
                      >
                        <Clerk.Loading scope="provider:github">
                          {(isLoading) =>
                            isLoading ? (
                              <Icons.spinner className="size-4 animate-spin" />
                            ) : (
                              <Icons.gitHub className="size-4" />
                            )
                          }
                        </Clerk.Loading>
                      </Button>
                    </Clerk.Connection>

                    {/* Google */}
                    <Clerk.Connection name="google" asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        type="button"
                        id="google-login-button"
                        disabled={isGlobalLoading}
                      >
                        <Clerk.Loading scope="provider:google">
                          {(isLoading) =>
                            isLoading ? (
                              <Icons.spinner className="size-4 animate-spin" />
                            ) : (
                              <Icons.google className="size-4" />
                            )
                          }
                        </Clerk.Loading>
                      </Button>
                    </Clerk.Connection>

                    {/* Apple */}
                    <Clerk.Connection name="apple" asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        type="button"
                        disabled={isGlobalLoading}
                      >
                        <Clerk.Loading scope="provider:apple">
                          {(isLoading) =>
                            isLoading ? (
                              <Icons.spinner className="size-4 animate-spin" />
                            ) : (
                              <Icons.apple className="size-4" />
                            )
                          }
                        </Clerk.Loading>
                      </Button>
                    </Clerk.Connection>

                    {/* Facebook */}
                    <Clerk.Connection name="facebook" asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        type="button"
                        disabled={isGlobalLoading}
                      >
                        <Clerk.Loading scope="provider:facebook">
                          {(isLoading) =>
                            isLoading ? (
                              <Icons.spinner className="size-4 animate-spin" />
                            ) : (
                              <SiFacebook className="size-4" />
                            )
                          }
                        </Clerk.Loading>
                      </Button>
                    </Clerk.Connection>
                  </div>

                  <p className="text-muted-foreground before:bg-border after:bg-border flex items-center gap-x-3 text-sm before:h-px before:flex-1 after:h-px after:flex-1">
                    or
                  </p>

                  <Clerk.Field name="identifier" className="space-y-2">
                    <Clerk.Label asChild>
                      <Label>Email address</Label>
                    </Clerk.Label>
                    <Clerk.Input
                      type="email"
                      id="email-login-field"
                      required
                      asChild
                    >
                      <Input />
                    </Clerk.Input>
                    <Clerk.FieldError className="text-destructive block text-sm" />
                  </Clerk.Field>
                </CardContent>

                <CardFooter>
                  <div className="grid w-full gap-y-4">
                    <SignIn.Action submit asChild>
                      <Button disabled={isGlobalLoading} id="login-button">
                        <Clerk.Loading>
                          {(isLoading) =>
                            isLoading ? (
                              <Icons.spinner className="size-4 animate-spin" />
                            ) : (
                              "Continue"
                            )
                          }
                        </Clerk.Loading>
                      </Button>
                    </SignIn.Action>

                    <Button
                      variant="link"
                      size="sm"
                      id="login-signup-button"
                      asChild
                    >
                      <Link href="/sign-up">
                        Don&apos;t have an account? Sign up
                      </Link>
                    </Button>
                  </div>
                </CardFooter>
              </Card>
            </SignIn.Step>

            {/* ──────────────── CHOOSE‑STRATEGY STEP */}
            <SignIn.Step name="choose-strategy">
              <Card className="w-full sm:w-96">
                <CardHeader>
                  <CardTitle>Use another method</CardTitle>
                  <CardDescription>
                    Facing issues? You can use any of these methods to sign in.
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-y-4">
                  <SignIn.SupportedStrategy name="email_code" asChild>
                    <Button
                      type="button"
                      variant="link"
                      disabled={isGlobalLoading}
                    >
                      Email code
                    </Button>
                  </SignIn.SupportedStrategy>
                  <SignIn.SupportedStrategy name="password" asChild>
                    <Button
                      type="button"
                      variant="link"
                      disabled={isGlobalLoading}
                    >
                      Password
                    </Button>
                  </SignIn.SupportedStrategy>
                </CardContent>
                <CardFooter>
                  <div className="grid w-full gap-y-4">
                    <SignIn.Action navigate="previous" asChild>
                      <Button disabled={isGlobalLoading}>
                        <Clerk.Loading>
                          {(isLoading) =>
                            isLoading ? (
                              <Icons.spinner className="size-4 animate-spin" />
                            ) : (
                              "Go back"
                            )
                          }
                        </Clerk.Loading>
                      </Button>
                    </SignIn.Action>
                  </div>
                </CardFooter>
              </Card>
            </SignIn.Step>

            {/* ──────────────── VERIFICATIONS STEP */}
            <SignIn.Step name="verifications">
              {/* Password strategy */}
              <SignIn.Strategy name="password">
                <Card className="w-full sm:w-96">
                  <CardHeader>
                    <CardTitle>Check your email</CardTitle>
                    <CardDescription>
                      Enter the verification code sent to your email
                    </CardDescription>
                    <p className="text-muted-foreground text-sm">
                      Welcome back <SignIn.SafeIdentifier />
                    </p>
                  </CardHeader>

                  <CardContent className="grid gap-y-4">
                    <Clerk.Field name="password" className="space-y-2">
                      <Clerk.Label asChild>
                        <Label>Password</Label>
                      </Clerk.Label>
                      <Clerk.Input
                        type="password"
                        asChild
                        id="password-login-field"
                      >
                        <Input />
                      </Clerk.Input>
                      <Clerk.FieldError className="text-destructive block text-sm" />
                    </Clerk.Field>
                  </CardContent>

                  <CardFooter>
                    <div className="grid w-full gap-y-4">
                      <SignIn.Action submit asChild>
                        <Button disabled={isGlobalLoading}>
                          <Clerk.Loading>
                            {(isLoading) =>
                              isLoading ? (
                                <Icons.spinner className="size-4 animate-spin" />
                              ) : (
                                "Continue"
                              )
                            }
                          </Clerk.Loading>
                        </Button>
                      </SignIn.Action>
                      <SignIn.Action navigate="choose-strategy" asChild>
                        <Button type="button" size="sm" variant="link">
                          Use another method
                        </Button>
                      </SignIn.Action>
                    </div>
                  </CardFooter>
                </Card>
              </SignIn.Strategy>

              {/* Email‑code strategy */}
              <SignIn.Strategy name="email_code">
                <Card className="w-full sm:w-96">
                  <CardHeader>
                    <CardTitle>Check your email</CardTitle>
                    <CardDescription>
                      Enter the verification code sent to your email
                    </CardDescription>
                    <p className="text-muted-foreground text-sm">
                      Welcome back <SignIn.SafeIdentifier />
                    </p>
                  </CardHeader>

                  <CardContent className="grid gap-y-4">
                    <Clerk.Field name="code" className="space-y-2">
                      <Clerk.Label className="sr-only">
                        Verification code
                      </Clerk.Label>
                      <div className="grid items-center justify-center gap-y-2">
                        <div className="flex justify-center text-center">
                          <Clerk.Input
                            type="otp"
                            className="flex justify-center has-[:disabled]:opacity-50"
                            autoSubmit
                            render={({ value, status }) => (
                              <div
                                data-status={status}
                                className={cn(
                                  "border-input relative flex size-10 items-center justify-center border-y border-r text-sm transition-all first:rounded-l-md first:border-l last:rounded-r-md",
                                  {
                                    "ring-ring ring-offset-background z-10 ring-2":
                                      status === "cursor" ||
                                      status === "selected",
                                  },
                                )}
                              >
                                {value}
                                {status === "cursor" && (
                                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                                    <div className="animate-caret-blink bg-foreground h-4 w-px duration-1000" />
                                  </div>
                                )}
                              </div>
                            )}
                          />
                        </div>
                        <Clerk.FieldError className="text-destructive block text-center text-sm" />
                        <SignIn.Action
                          asChild
                          resend
                          className="text-muted-foreground"
                          fallback={({ resendableAfter }) => (
                            <p className="text-muted-foreground text-sm">
                              Didn&apos;t recieve a code? Resend (
                              <span className="tabular-nums">
                                {resendableAfter}
                              </span>
                              )
                            </p>
                          )}
                        >
                          <Button type="button" variant="link" size="sm">
                            Didn&apos;t recieve a code? Resend
                          </Button>
                        </SignIn.Action>
                      </div>
                    </Clerk.Field>
                  </CardContent>

                  <CardFooter>
                    <div className="grid w-full gap-y-4">
                      <SignIn.Action submit asChild>
                        <Button disabled={isGlobalLoading}>
                          <Clerk.Loading>
                            {(isLoading) =>
                              isLoading ? (
                                <Icons.spinner className="size-4 animate-spin" />
                              ) : (
                                "Continue"
                              )
                            }
                          </Clerk.Loading>
                        </Button>
                      </SignIn.Action>
                      <SignIn.Action navigate="choose-strategy" asChild>
                        <Button size="sm" variant="link">
                          Use another method
                        </Button>
                      </SignIn.Action>
                    </div>
                  </CardFooter>
                </Card>
              </SignIn.Strategy>
            </SignIn.Step>
          </>
        )}
      </Clerk.Loading>
    </SignIn.Root>
  );
}
