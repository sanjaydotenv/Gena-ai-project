import {
  HumanMessage,
  AIMessage,
  createAgent,
  AIMessageChunk,
} from "langchain";
import {
  createConversationDAO,
  createMessageDAO,
  findAllConversationByUserId,
  findConversationByIdAndUser,
  findConversationDao,
  findMessagesByConversation,
} from "../DAO/chat.dao.js";
import { generateTitle } from "../services/generateConversationTitle.service.js";
import { MCPAdapter } from "@langchain/mcp-adapters";
import model from "../services/main.service.js";
import { _Config } from "../config/config.js";
import { getUserContext, setUserContext } from "../services/memory.tool.js";

const adapter = new MCPAdapter({
  servers: {
    tavily: {
      url: _Config.TAVILY_API_KEY,
    },
  },
});

const tools = await adapter.listTools();

const convesationController = async (req, res) => {
  const { content, conversation: conversationId } = req.body;
  const { id } = req.user;

  let conversation;
  let fullResponse = "";

  try {
    if (!conversationId) {
      const { title } = await generateTitle(content);
      conversation = await createConversationDAO(id, title);
    } else {
      conversation = await findConversationDao(id, conversationId);

      if (!conversation) {
        return res.status(404).json({
          message: "Conversation not found",
        });
      }
    }

    const previousMessages = (
      await findMessagesByConversation(conversation._id)
    )
      .slice(-6)
      .map((msg) => {
        if (msg.role === "user") {
          return new HumanMessage(msg.content);
        }

        if (msg.role === "assistant") {
          return new AIMessage(msg.content);
        }

        return null;
      })
      .filter(Boolean);

    const messages = [...previousMessages, new HumanMessage(content)];

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    res.flushHeaders?.();

    res.write(
      `data: ${JSON.stringify({
        conversationId: conversation.id,
        title: conversation.title,
      })}\n\n`,
    );

    // 5. Save user message
    await createMessageDAO({
      role: "user",
      content,
      conversation: conversation._id,
    });

    const agent = createAgent({
      model,
      tools: [getUserContext, setUserContext, ...tools],
    });

    const stream = await agent.stream(
      { messages },
      {
        streamMode: "messages",
        configurable: {
          userId: id,
        },
      },
    );

    for await (const [chunk, metadata] of stream) {
      let text = "";

      if (chunk instanceof AIMessageChunk) {
        if (typeof chunk.content === "string") {
          text = chunk.content;
        } else if (Array.isArray(chunk.content)) {
          text = chunk.content
            .filter((item) => item.type === "text")
            .map((item) => item.text)
            .join("");
        }
      }

      if (!text) continue;

      fullResponse += text;

      // Send chunk to frontend
      if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({
            chunk: text,
          })}\n\n`,
        );
      }
    }

    if (fullResponse) {
      await createMessageDAO({
        role: "assistant",
        content: fullResponse,
        conversation: conversation._id,
      });
    }

    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    }
  } catch (error) {
    console.error("CONVERSATION ERROR:", error);
    console.error("ERROR MESSAGE:", error.message);

    if (!res.writableEnded) {
      if (res.headersSent) {
        res.write(
          `data: ${JSON.stringify({
            error: error.message,
          })}\n\n`,
        );

        res.end();
      } else {
        res.status(500).json({
          message: error.message || "Something went wrong",
        });
      }
    }
  }
};

const getAllConversationController = async (req, res) => {
  const { id } = req.user;

  const conversations = await findAllConversationByUserId(id);

  res.status(200).json({
    message: "all conversation fetched successfully",
    conversations,
  });
};

const getAllMessageByConersation = async (req, res) => {
  const { conversationId } = req.params;
  const { id } = req.user;

  const conversation = await findConversationByIdAndUser(id, conversationId);

  if (conversation.length === 0) {
    return res.status(404).json({
      message: "conversation not found",
    });
  }

  const messages = (await findMessagesByConversation(conversation._id)).filter(
    (message) => message.role !== "tool",
  );

  res.status(200).json({
    message: "all message fetched successfully",
    messages,
  });
};

export default {
  convesationController,
  getAllConversationController,
  getAllMessageByConersation,
};
