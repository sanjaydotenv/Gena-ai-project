import { useDispatch, useSelector } from "react-redux";

import {
  getAllConversationAPI,
  getMessagesByConversationIdAPI,
  handleConversationAPI,
} from "../api/chatAPI";

import {
  addMessage,
  setAiLatestMessage,
  setAllConversation,
  setAllMessagesByConversation,
  setCurrentConversation,
  resetAiLatestMessage,
  updateLastAssistantMessage, // ADD THIS
} from "../slice/chat.slice";

import { useState } from "react";

const useChatHook = () => {
  const [userMsg, setUserMsg] = useState("");

  const dispatch = useDispatch();

  const { accessToken } = useSelector((state) => state.auth);
  const {currentConversation} = useSelector(state => state.chat)



  const handleAllChatConversation = async () => {
    const response = await getAllConversationAPI(accessToken);

    dispatch(setAllConversation(response.data.conversations));
  };

  const handleConversationMsg = async (conversation) => {
    dispatch(setCurrentConversation(conversation));

    const response = await getMessagesByConversationIdAPI(conversation, accessToken);

    dispatch(setAllMessagesByConversation(response.data.messages));
  };


  const handleUserMsgSend = async () => {
  if (!userMsg.trim()) return;

  const content = userMsg;

  setUserMsg("");

  // 1. Add user message
  dispatch(
    addMessage({
      role: "user",
      content,
    })
  );

  // 2. Reset previous streaming response
  dispatch(resetAiLatestMessage());

  // 3. Add empty assistant message
  dispatch(
    addMessage({
      role: "assistant",
      content: "",
    })
  );

  try {
    const response = await handleConversationAPI(
      content,
      currentConversation,
      accessToken
    );

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    let buffer = "";
    let fullResponse = "";

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split("\n\n");

      buffer = events.pop() || "";

      for (const event of events) {
        if (!event.startsWith("data: ")) continue;

        const data = JSON.parse(event.slice(6));

        // First response: conversation information
        if (data.conversationId) {
          const newConversation = {
            _id: data.conversationId,
            title: data.title,
          };

          dispatch(setCurrentConversation(newConversation));

          // Don't fetch and overwrite messages during streaming.
        }

        // AI streaming chunks
        if (data.chunk) {
          fullResponse += data.chunk;

          dispatch(setAiLatestMessage(data.chunk));
        }
      }
    }

    // 4. Save complete AI response in Redux messages
    dispatch(updateLastAssistantMessage(fullResponse));

    // 5. Clear temporary streaming response
    dispatch(resetAiLatestMessage());

  } catch (error) {
    console.log("Chat Error:", error.message);
  }
};

  return {
    handleAllChatConversation,
    handleConversationMsg,
    handleUserMsgSend,
    setUserMsg,
    userMsg,
  };
};

export default useChatHook;
