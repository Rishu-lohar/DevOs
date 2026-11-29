
"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  MessageSquarePlus,
  Sparkles,
  Copy,
  Check,
  RefreshCw,
  ThumbsUp,
  ThumbsDown,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import { motion } from "framer-motion";

import { PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/feedback";
import { mentorSuggestedPrompts } from "@/lib/data";
import { cn } from "@/lib/utils";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  time: string;
};

type Conversation = {
  id: string;
  title: string;
  updatedAt: string;
  pinned: boolean;
  messages: { content: string }[];
};

type Feedback = "like" | "dislike";

export default function AiMentorPage() {
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [conversations, setConversations] = React.useState<Conversation[]>([]);
  const [selectedConversationId, setSelectedConversationId] = React.useState<string | null>(null);
  const [conversationError, setConversationError] = React.useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = React.useState(true);
  const [editingMessageId, setEditingMessageId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState("");
  const [input, setInput] = React.useState("");
  const [thinking, setThinking] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<
    Record<string, Feedback>
  >({});

  const endRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  const refreshConversations = React.useCallback(async () => {
    const response = await fetch("/api/mentor/conversations", { cache: "no-store" });
    const payload = (await response.json()) as
      | { conversations: Conversation[] }
      | { error?: string };
    if (!response.ok || !("conversations" in payload)) {
      throw new Error("error" in payload ? payload.error : "Unable to load conversations");
    }
    setConversations(payload.conversations);
    setHistoryLoading(false);
    return payload.conversations;
  }, []);

  const loadConversation = React.useCallback(async (conversationId: string) => {
    setConversationError(null);
    const response = await fetch(
      `/api/mentor/conversations/${encodeURIComponent(conversationId)}`,
      { cache: "no-store" },
    );
    const payload = (await response.json()) as
      | {
          id: string;
          messages: Array<{ id: string; role: string; content: string; createdAt: string }>;
        }
      | { error?: string };
    if (!response.ok || !("messages" in payload)) {
      throw new Error("error" in payload ? payload.error : "Unable to load conversation");
    }
    setSelectedConversationId(payload.id);
    setEditingMessageId(null);
    setMessages(
      payload.messages.flatMap((message) =>
        (message.role === "user" || message.role === "assistant")
          ? [{
              id: message.id,
              role: message.role,
              content: message.content,
              time: message.createdAt,
            }]
          : [],
      ),
    );
    setFeedback({});
    setCopiedId(null);
  }, []);

  React.useEffect(() => {
    let active = true;
    void refreshConversations()
      .then(async (items) => {
        if (!active || !items[0]) return;
        await loadConversation(items[0].id);
      })
      .catch((error: unknown) => {
        if (active) {
          setHistoryLoading(false);
          setConversationError(
            error instanceof Error ? error.message : "Unable to load conversations",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [loadConversation, refreshConversations]);

  React.useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.style.height = "auto";
    const nextHeight = Math.min(textarea.scrollHeight, 160);
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > 160 ? "auto" : "hidden";
  }, [input]);

  React.useEffect(() => {
    endRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "end",
    });
  }, [messages, thinking]);

  const requestAI = async (
    value: string,
    history: Message[] = [],
    regenerateMessageId?: string,
    editMessageId?: string,
  ) => {
    const response = await fetch("/api/mentor/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: value,
        history: history
          .filter((m) => m.role === "user" || m.role === "assistant")
          .map((m) => ({
            role: m.role,
            content: m.content,
          })),
        conversationId: selectedConversationId ?? undefined,
        regenerateMessageId,
        editMessageId,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "AI request failed");
    }

    if (typeof data.reply !== "string") {
      throw new Error("Invalid AI response");
    }

    if (typeof data.conversationId !== "string") {
      throw new Error("AI response did not include a conversation");
    }
    if (typeof data.messageId !== "string") {
      throw new Error("AI response did not include a saved message");
    }
    return {
      reply: data.reply,
      conversationId: data.conversationId,
      messageId: data.messageId,
    };
  };

  const send = async (text: string) => {
    const value = text.trim();

    if (!value || thinking) return;

    setInput("");

    const userMessage: Message = {
      id: `u-${crypto.randomUUID()}`,
      role: "user",
      content: value,
      time: "now",
    };

    setMessages((prev) => [...prev, userMessage]);
    setThinking(true);

    try {
      const result = await requestAI(value, messages);
      setSelectedConversationId(result.conversationId);

      setMessages((prev) => [
        ...prev,
        {
          id: result.messageId,
          role: "assistant",
          content: result.reply,
          time: "now",
        },
      ]);
      void refreshConversations().catch((error: unknown) => {
        setConversationError(
          error instanceof Error ? error.message : "Unable to refresh conversations",
        );
      });
    } catch (error) {
      console.error("AI Mentor error:", error);

      setMessages((prev) => [
        ...prev,
        {
          id: `e-${crypto.randomUUID()}`,
          role: "assistant",
          content:
            error instanceof Error
              ? `AI Error: ${error.message}`
              : "Unable to connect to DevHub AI.",
          time: "now",
        },
      ]);
    } finally {
      setThinking(false);
      textareaRef.current?.focus();
    }
  };

  const regenerate = async (messageId: string) => {
    if (thinking) return;

    const messageIndex = messages.findIndex(
      (message) => message.id === messageId,
    );

    const previousUser = messages
      .slice(0, messageIndex)
      .reverse()
      .find((message) => message.role === "user");

    if (!previousUser) return;

    setMessages((prev) => prev.slice(0, messageIndex));
    setThinking(true);

    try {
      const result = await requestAI(previousUser.content, [], messageId);
      setSelectedConversationId(result.conversationId);

      setMessages((prev) => [
        ...prev,
        {
          id: result.messageId,
          role: "assistant",
          content: result.reply,
          time: "now",
        },
      ]);
      void refreshConversations().catch((error: unknown) => {
        setConversationError(
          error instanceof Error ? error.message : "Unable to refresh conversations",
        );
      });
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${crypto.randomUUID()}`,
          role: "assistant",
          content:
            error instanceof Error
              ? `AI Error: ${error.message}`
              : "Unable to regenerate response.",
          time: "now",
        },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const copyMessage = async (message: Message) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);

      window.setTimeout(() => {
        setCopiedId((current) =>
          current === message.id ? null : current,
        );
      }, 1800);
    } catch (error) {
      console.error("Copy failed:", error);
    }
  };

  const startNewChat = async () => {
    if (thinking) return;
    setConversationError(null);
    try {
      const response = await fetch("/api/mentor/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
      const payload = await response.json();
      if (!response.ok || typeof payload.id !== "string") throw new Error(payload.error ?? "Unable to create conversation");
      setMessages([]); setSelectedConversationId(payload.id); setInput(""); setFeedback({}); setCopiedId(null); setEditingMessageId(null);
      await refreshConversations(); textareaRef.current?.focus();
    } catch (error) { setConversationError(error instanceof Error ? error.message : "Unable to create conversation"); }
  };

  const updateConversation = async (conversationId: string, update: { title?: string; pinned?: boolean }) => {
    const response = await fetch("/api/mentor/conversations/" + encodeURIComponent(conversationId), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(update) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "Unable to update conversation");
    await refreshConversations();
  };

  const renameConversation = async (conversation: Conversation) => {
    const title = window.prompt("Rename conversation", conversation.title);
    if (title === null || !title.trim() || title.trim() === conversation.title) return;
    try { await updateConversation(conversation.id, { title: title.trim() }); }
    catch (error) { setConversationError(error instanceof Error ? error.message : "Unable to rename conversation"); }
  };

  const togglePin = async (conversation: Conversation) => {
    try { await updateConversation(conversation.id, { pinned: !conversation.pinned }); }
    catch (error) { setConversationError(error instanceof Error ? error.message : "Unable to update pin"); }
  };

  const deleteConversation = async (conversation: Conversation) => {
    if (!window.confirm("Delete “" + conversation.title + "” and its messages? This cannot be undone.")) return;
    try {
      const response = await fetch("/api/mentor/conversations/" + encodeURIComponent(conversation.id), { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to delete conversation");
      if (selectedConversationId === conversation.id) { setSelectedConversationId(null); setMessages([]); setEditingMessageId(null); }
      await refreshConversations();
    } catch (error) { setConversationError(error instanceof Error ? error.message : "Unable to delete conversation"); }
  };

  const saveEditedMessage = async () => {
    if (!editingMessageId || !selectedConversationId || !editDraft.trim() || thinking) return;
    const index = messages.findIndex((message) => message.id === editingMessageId);
    if (index < 0) return;
    const updatedUserMessage = { ...messages[index]!, content: editDraft.trim() };
    setThinking(true); setConversationError(null);
    try {
      const result = await requestAI(updatedUserMessage.content, [], undefined, editingMessageId);
      setMessages([...messages.slice(0, index), updatedUserMessage, { id: result.messageId, role: "assistant", content: result.reply, time: "now" }]);
      setEditingMessageId(null); await refreshConversations();
    } catch (error) { setConversationError(error instanceof Error ? error.message : "Unable to edit message"); }
    finally { setThinking(false); }
  };

  const conversationControls = (conversation: Conversation) => (
    <div className="flex shrink-0 items-center gap-0.5">
      <button type="button" disabled={thinking} onClick={() => void togglePin(conversation)} title={conversation.pinned ? "Unpin conversation" : "Pin conversation"} aria-label={conversation.pinned ? "Unpin conversation" : "Pin conversation"} className="rounded p-1 text-text-muted hover:bg-surface-hover hover:text-text-primary">
        {conversation.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
      </button>
      <button type="button" disabled={thinking} onClick={() => void renameConversation(conversation)} title="Rename conversation" aria-label="Rename conversation" className="rounded p-1 text-text-muted hover:bg-surface-hover hover:text-text-primary"><Pencil className="h-3 w-3" /></button>
      <button type="button" disabled={thinking} onClick={() => void deleteConversation(conversation)} title="Delete conversation" aria-label="Delete conversation" className="rounded p-1 text-text-muted hover:bg-surface-hover hover:text-danger"><Trash2 className="h-3 w-3" /></button>
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="AI Mentor"
        description="Your intelligent developer assistant."
        actions={
          <>
            <Badge variant="accent">
              <Sparkles className="mr-1 h-3 w-3" />
              Local AI · Qwen3
            </Badge>

            <Button
              variant="secondary"
              size="sm"
              data-testid="mentor-new-chat"
              onClick={startNewChat}
              disabled={thinking}
            >
              <MessageSquarePlus className="mr-1 h-3.5 w-3.5" />
              New chat
            </Button>
          </>
        }
      />

      <section className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
          <aside
            aria-label="Conversation history"
            className="hidden w-56 shrink-0 flex-col border-r border-border bg-surface/40 md:flex"
          >
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-xs font-semibold text-text-primary">Conversation history</h2>
            </div>
            {conversationError && (
              <p role="alert" className="px-3 py-2 text-[11px] text-danger">{conversationError}</p>
            )}
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
              {historyLoading && <p className="px-3 py-2 text-xs text-text-muted">Loading conversations…</p>}
              {!historyLoading && conversations.length === 0 && <p className="px-3 py-2 text-xs text-text-muted">No saved conversations yet.</p>}
              {conversations.map((conversation) => (
                <div key={conversation.id} className={cn("flex items-center gap-1 rounded-lg px-1", selectedConversationId === conversation.id && "bg-surface-hover")}>
                  <button type="button" disabled={thinking} onClick={() => { void loadConversation(conversation.id).catch((error: unknown) => setConversationError(error instanceof Error ? error.message : "Unable to load conversation")); }} className="min-w-0 flex-1 rounded-lg px-2 py-2 text-left transition hover:bg-surface-hover disabled:opacity-50" aria-current={selectedConversationId === conversation.id ? "page" : undefined}>
                    <span className="block truncate text-xs font-medium text-text-primary">{conversation.pinned ? "📌 " : ""}{conversation.title}</span>
                    <span className="mt-1 block truncate text-[10px] text-text-muted">{conversation.messages[0]?.content ?? "No messages"}</span>
                  </button>
                  {conversationControls(conversation)}
                </div>
              ))}
            </div>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="border-b border-border px-4 py-2 md:hidden">
              <label className="sr-only" htmlFor="mentor-conversation-select">Conversation history</label>
              <select
                id="mentor-conversation-select"
                value={selectedConversationId ?? ""}
                onChange={(event) => {
                  if (event.target.value) {
                    void loadConversation(event.target.value).catch((error: unknown) => {
                      setConversationError(
                        error instanceof Error ? error.message : "Unable to load conversation",
                      );
                    });
                  }
                }}
                className="h-8 w-full rounded-md border border-border bg-surface px-2 text-xs text-text-primary"
              >
                <option value="">New conversation</option>
                {conversations.map((conversation) => (
                  <option key={conversation.id} value={conversation.id}>{conversation.title}</option>
                ))}
              </select>
              {selectedConversationId && conversations.find((conversation) => conversation.id === selectedConversationId) && (
                <div className="mt-2 flex justify-end gap-2">
                  {conversationControls(conversations.find((conversation) => conversation.id === selectedConversationId)!)}
                </div>
              )}
            </div>
            <div
              data-testid="mentor-messages"
              className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6"
            >
              <div className="mx-auto max-w-[800px] space-y-6">

            {messages.length === 0 && (
              <div className="flex min-h-[55vh] flex-col items-center justify-center text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-surface">
                  <Sparkles className="h-7 w-7 text-accent" />
                </div>

                <h2 className="text-xl font-semibold text-text-primary">
                  How can I help you today?
                </h2>

                <p className="mt-2 max-w-md text-sm text-text-muted">
                  Ask about coding, architecture, debugging,
                  projects or your development roadmap.
                </p>

                <div className="mt-7 flex max-w-xl flex-wrap justify-center gap-2">
                  {mentorSuggestedPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => send(prompt)}
                      disabled={thinking}
                      className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-text-secondary transition hover:border-accent hover:bg-surface-hover hover:text-text-primary disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => (
              <motion.div
                key={message.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                className={cn(
                  "flex",
                  message.role === "user"
                    ? "justify-end"
                    : "justify-start",
                )}
              >
                <div className="max-w-[90%] sm:max-w-[85%]">

                  {message.role === "assistant" && (
                    <div className="mb-2 flex items-center gap-2 text-[11px] font-medium text-accent">
                      <Sparkles className="h-3.5 w-3.5" />
                      DevHub AI
                    </div>
                  )}

                  <div
                    className={cn(
                      "rounded-xl border px-4 py-3 text-[13px] leading-7",
                      message.role === "user"
                        ? "rounded-br-sm border-accent-border bg-accent-subtle text-text-primary"
                        : "rounded-bl-sm border-border bg-card text-text-secondary",
                    )}
                  >
                    {message.role === "assistant" ? (
                      <div className="max-w-none break-words [&_h1]:mb-3 [&_h1]:mt-4 [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:text-text-primary [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-text-primary [&_h3]:mb-2 [&_h3]:mt-3 [&_h3]:font-semibold [&_h3]:text-text-primary [&_p]:mb-3 [&_p:last-child]:mb-0 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_strong]:font-semibold [&_strong]:text-text-primary [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-accent [&_blockquote]:pl-3 [&_blockquote]:text-text-muted [&_a]:text-accent [&_a]:underline [&_hr]:my-4 [&_hr]:border-border [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-border [&_th]:bg-surface [&_th]:p-2 [&_td]:border [&_td]:border-border [&_td]:p-2 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-border [&_pre]:bg-[#08090A] [&_pre]:p-3 [&_code]:rounded [&_code]:bg-surface [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_pre_code]:bg-transparent [&_pre_code]:p-0">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {message.content}
                        </ReactMarkdown>
                      </div>
                    ) : editingMessageId === message.id ? (
                      <div className="space-y-2">
                        <textarea aria-label="Edit your message" value={editDraft} onChange={(event) => setEditDraft(event.target.value)} maxLength={4000} className="min-h-24 w-full resize-y rounded-md border border-border bg-surface p-2 text-sm text-text-primary outline-none focus:border-accent" />
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" size="sm" onClick={() => setEditingMessageId(null)} disabled={thinking}>Cancel</Button>
                          <Button variant="primary" size="sm" onClick={() => void saveEditedMessage()} disabled={!editDraft.trim() || thinking}>Save and regenerate</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap break-words">{message.content}</div>
                    )}
                  </div>

                  {message.role === "user" && !message.id.startsWith("u-") && (
                    <div className="mt-1 flex justify-end">
                      <button type="button" onClick={() => { setEditingMessageId(message.id); setEditDraft(message.content); }} disabled={thinking} aria-label="Edit message" title="Edit message" className="rounded-md p-1.5 text-text-muted transition hover:bg-surface-hover hover:text-text-primary disabled:opacity-40"><Pencil className="h-3.5 w-3.5" /></button>
                    </div>
                  )}
                  {message.role === "assistant" && (
                    <div className="mt-2 flex items-center gap-1 text-text-muted">

                      <button
                        onClick={() => copyMessage(message)}
                        title="Copy response"
                        aria-label="Copy response"
                        className="rounded-md p-1.5 transition hover:bg-surface-hover hover:text-text-primary"
                      >
                        {copiedId === message.id ? (
                          <Check className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {!message.id.startsWith("e-") && (
                        <button
                          onClick={() => regenerate(message.id)}
                          disabled={thinking}
                          title="Regenerate response"
                          aria-label="Regenerate response"
                          className="rounded-md p-1.5 transition hover:bg-surface-hover hover:text-text-primary disabled:opacity-40"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        onClick={() =>
                          setFeedback((prev) => ({
                            ...prev,
                            [message.id]: "like",
                          }))
                        }
                        title="Good response"
                        aria-label="Like response"
                        className={cn(
                          "rounded-md p-1.5 transition hover:bg-surface-hover hover:text-text-primary",
                          feedback[message.id] === "like" &&
                          "text-success",
                        )}
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                      </button>

                      <button
                        onClick={() =>
                          setFeedback((prev) => ({
                            ...prev,
                            [message.id]: "dislike",
                          }))
                        }
                        title="Bad response"
                        aria-label="Dislike response"
                        className={cn(
                          "rounded-md p-1.5 transition hover:bg-surface-hover hover:text-text-primary",
                          feedback[message.id] === "dislike" &&
                          "text-danger",
                        )}
                      >
                        <ThumbsDown className="h-3.5 w-3.5" />
                      </button>

                      {copiedId === message.id && (
                        <span className="ml-1 text-[10px] text-success">
                          Copied
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </motion.div>
            ))}

            {thinking && (
              <div className="flex justify-start">
                <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-xs text-text-muted">
                  <Spinner />
                  DevHub AI is thinking...
                </div>
              </div>
            )}

            <div ref={endRef} />
          </div>
        </div>

            <div className="shrink-0 border-t border-border px-4 py-3 sm:px-6">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              send(input);
            }}
            className="mx-auto max-w-[800px]"
          >
            <div className="flex items-end gap-2 rounded-xl border border-border bg-surface p-2 transition-colors focus-within:border-accent">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    send(input);
                  }
                }}
                rows={1}
                aria-label="Message DevHub AI"
                placeholder="Ask DevHub AI anything..."
                data-testid="mentor-input"
                className="max-h-[160px] min-h-[28px] flex-1 resize-none overflow-y-hidden bg-transparent px-1.5 py-1 text-[13px] text-text-primary outline-none placeholder:text-text-muted"
              />

              <Button
                type="submit"
                variant="primary"
                size="icon"
                aria-label="Send message"
                disabled={!input.trim() || thinking}
                data-testid="mentor-send"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
            </div>

            <p className="mt-2 text-center text-[10px] text-text-muted">
              Powered by Local AI · Qwen3
            </p>
          </form>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
