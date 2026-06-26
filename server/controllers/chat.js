import { TryCatch } from "../middlewares/error.js";
import { ErrorHandler } from "../utils/utility.js";
import {
  deletFilesFromCloudinary,
  emitEvent,
  uploadFilesToCloudinary,
} from "../utils/features.js";
import {
  ALERT,
  NEW_MESSAGE,
  NEW_MESSAGE_ALERT,
  REFETCH_CHATS,
} from "../constants/events.js";
import { getOtherMember } from "../lib/helper.js";
import prisma from "../utils/prisma.js";

// Small helper: shape a Prisma user row the way the old Mongoose user doc
// looked (_id instead of id, avatar as {public_id, url}) so helper.js and
// the frontend keep working unchanged.
const shapeUser = (user) => ({
  _id: user.id,
  name: user.name,
  avatar: { url: user.avatarUrl, public_id: user.avatarPublicId },
});

const newGroupChat = TryCatch(async (req, res, next) => {
  const { name, members } = req.body;

  const allMembers = [...members, req.user];

  const chat = await prisma.chat.create({
    data: {
      name,
      groupChat: true,
      creatorId: req.user,
    },
  });

  await prisma.chatMember.createMany({
    data: allMembers.map((userId) => ({ chatId: chat.id, userId })),
  });

  emitEvent(req, ALERT, allMembers, `Welcome to ${name} group`);
  emitEvent(req, REFETCH_CHATS, members);

  return res.status(201).json({
    success: true,
    message: "Group Created",
  });
});

const getMyChats = TryCatch(async (req, res, next) => {
  const chats = await prisma.chat.findMany({
    where: { members: { some: { userId: req.user } } },
    include: { members: { include: { user: true } } },
  });

  const transformedChats = chats.map(({ id, name, members, groupChat }) => {
    const memberUsers = members.map((m) => shapeUser(m.user));
    const otherMember = getOtherMember(memberUsers, req.user);

    return {
      _id: id,
      groupChat,
      avatar: groupChat
        ? memberUsers.slice(0, 3).map(({ avatar }) => avatar.url)
        : [otherMember.avatar.url],
      name: groupChat ? name : otherMember.name,
      members: memberUsers.reduce((prev, curr) => {
        if (curr._id.toString() !== req.user.toString()) {
          prev.push(curr._id);
        }
        return prev;
      }, []),
    };
  });

  return res.status(200).json({
    success: true,
    chats: transformedChats,
  });
});

const getMyGroups = TryCatch(async (req, res, next) => {
  const chats = await prisma.chat.findMany({
    where: {
      members: { some: { userId: req.user } },
      groupChat: true,
      creatorId: req.user,
    },
    include: { members: { include: { user: true } } },
  });

  const groups = chats.map(({ members, id, groupChat, name }) => ({
    _id: id,
    groupChat,
    name,
    avatar: members.slice(0, 3).map((m) => m.user.avatarUrl),
  }));

  return res.status(200).json({
    success: true,
    groups,
  });
});

const addMembers = TryCatch(async (req, res, next) => {
  const { chatId, members } = req.body;

  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: { members: true },
  });

  if (!chat) return next(new ErrorHandler("Chat not found", 404));

  if (!chat.groupChat)
    return next(new ErrorHandler("This is not a group chat", 400));

  if (chat.creatorId.toString() !== req.user.toString())
    return next(new ErrorHandler("You are not allowed to add members", 403));

  const allNewMembersPromise = members.map((i) =>
    prisma.user.findUnique({ where: { id: i }, select: { id: true, name: true } })
  );

  const allNewMembers = await Promise.all(allNewMembersPromise);

  const existingMemberIds = chat.members.map((m) => m.userId.toString());

  const uniqueMembers = allNewMembers.filter(
    (i) => !existingMemberIds.includes(i.id.toString())
  );

  if (chat.members.length + uniqueMembers.length > 100)
    return next(new ErrorHandler("Group members limit reached", 400));

  if (uniqueMembers.length > 0) {
    await prisma.chatMember.createMany({
      data: uniqueMembers.map((i) => ({ chatId: chat.id, userId: i.id })),
    });
  }

  const allUsersName = allNewMembers.map((i) => i.name).join(", ");

  const updatedMembers = await prisma.chatMember.findMany({
    where: { chatId: chat.id },
    select: { userId: true },
  });
  const memberIds = updatedMembers.map((m) => m.userId);

  emitEvent(
    req,
    ALERT,
    memberIds,
    `${allUsersName} has been added in the group`
  );

  emitEvent(req, REFETCH_CHATS, memberIds);

  return res.status(200).json({
    success: true,
    message: "Members added successfully",
  });
});

const removeMember = TryCatch(async (req, res, next) => {
  const { userId, chatId } = req.body;

  const [chat, userThatWillBeRemoved] = await Promise.all([
    prisma.chat.findUnique({ where: { id: chatId }, include: { members: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
  ]);

  if (!chat) return next(new ErrorHandler("Chat not found", 404));

  if (!chat.groupChat)
    return next(new ErrorHandler("This is not a group chat", 400));

  if (chat.creatorId.toString() !== req.user.toString())
    return next(new ErrorHandler("You are not allowed to add members", 403));

  if (chat.members.length <= 3)
    return next(new ErrorHandler("Group must have at least 3 members", 400));

  const allChatMembers = chat.members.map((i) => i.userId.toString());

  await prisma.chatMember.deleteMany({
    where: { chatId: chat.id, userId: userId },
  });

  const remainingMembers = allChatMembers.filter(
    (member) => member.toString() !== userId.toString()
  );

  emitEvent(req, ALERT, remainingMembers, {
    message: `${userThatWillBeRemoved.name} has been removed from the group`,
    chatId,
  });

  emitEvent(req, REFETCH_CHATS, allChatMembers);

  return res.status(200).json({
    success: true,
    message: "Member removed successfully",
  });
});

const leaveGroup = TryCatch(async (req, res, next) => {
  const chatId = req.params.id;

  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: { members: true },
  });

  if (!chat) return next(new ErrorHandler("Chat not found", 404));

  if (!chat.groupChat)
    return next(new ErrorHandler("This is not a group chat", 400));

  const remainingMembers = chat.members
    .map((m) => m.userId)
    .filter((member) => member.toString() !== req.user.toString());

  if (remainingMembers.length < 3)
    return next(new ErrorHandler("Group must have at least 3 members", 400));

  let newCreatorId = chat.creatorId;
  if (chat.creatorId.toString() === req.user.toString()) {
    const randomElement = Math.floor(Math.random() * remainingMembers.length);
    newCreatorId = remainingMembers[randomElement];
  }

  const [user] = await Promise.all([
    prisma.user.findUnique({ where: { id: req.user }, select: { name: true } }),
    prisma.chatMember.deleteMany({ where: { chatId, userId: req.user } }),
    prisma.chat.update({
      where: { id: chatId },
      data: { creatorId: newCreatorId },
    }),
  ]);

  emitEvent(req, ALERT, remainingMembers, {
    chatId,
    message: `User ${user.name} has left the group`,
  });

  return res.status(200).json({
    success: true,
    message: "Leave Group Successfully",
  });
});

const sendAttachments = TryCatch(async (req, res, next) => {
  const { chatId } = req.body;

  const files = req.files || [];

  if (files.length < 1)
    return next(new ErrorHandler("Please Upload Attachments", 400));

  if (files.length > 5)
    return next(new ErrorHandler("Files Can't be more than 5", 400));

  const [chat, me] = await Promise.all([
    prisma.chat.findUnique({ where: { id: chatId }, include: { members: true } }),
    prisma.user.findUnique({ where: { id: req.user }, select: { id: true, name: true } }),
  ]);

  if (!chat) return next(new ErrorHandler("Chat not found", 404));

  if (files.length < 1)
    return next(new ErrorHandler("Please provide attachments", 400));

  const attachments = await uploadFilesToCloudinary(files);

  const message = await prisma.message.create({
    data: {
      content: "",
      attachments,
      senderId: me.id,
      chatId,
    },
  });

  const messageForRealTime = {
    _id: message.id,
    content: message.content,
    attachments: message.attachments,
    chat: chatId,
    createdAt: message.createdAt,
    sender: {
      _id: me.id,
      name: me.name,
    },
  };

  const memberIds = chat.members.map((m) => m.userId);

  emitEvent(req, NEW_MESSAGE, memberIds, {
    message: messageForRealTime,
    chatId,
  });

  emitEvent(req, NEW_MESSAGE_ALERT, memberIds, { chatId });

  return res.status(200).json({
    success: true,
    message,
  });
});

const getChatDetails = TryCatch(async (req, res, next) => {
  if (req.query.populate === "true") {
    const chat = await prisma.chat.findUnique({
      where: { id: req.params.id },
      include: { members: { include: { user: true } } },
    });

    if (!chat) return next(new ErrorHandler("Chat not found", 404));

    const transformedChat = {
      _id: chat.id,
      name: chat.name,
      groupChat: chat.groupChat,
      creator: chat.creatorId,
      members: chat.members.map(({ user }) => ({
        _id: user.id,
        name: user.name,
        avatar: user.avatarUrl,
      })),
    };

    return res.status(200).json({
      success: true,
      chat: transformedChat,
    });
  } else {
    const chat = await prisma.chat.findUnique({
      where: { id: req.params.id },
      include: { members: true },
    });
    if (!chat) return next(new ErrorHandler("Chat not found", 404));

    const transformedChat = {
      _id: chat.id,
      name: chat.name,
      groupChat: chat.groupChat,
      creator: chat.creatorId,
      members: chat.members.map((m) => m.userId),
    };

    return res.status(200).json({
      success: true,
      chat: transformedChat,
    });
  }
});

const renameGroup = TryCatch(async (req, res, next) => {
  const chatId = req.params.id;
  const { name } = req.body;

  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: { members: true },
  });

  if (!chat) return next(new ErrorHandler("Chat not found", 404));

  if (!chat.groupChat)
    return next(new ErrorHandler("This is not a group chat", 400));

  if (chat.creatorId.toString() !== req.user.toString())
    return next(
      new ErrorHandler("You are not allowed to rename the group", 403)
    );

  await prisma.chat.update({
    where: { id: chatId },
    data: { name },
  });

  const memberIds = chat.members.map((m) => m.userId);
  emitEvent(req, REFETCH_CHATS, memberIds);

  return res.status(200).json({
    success: true,
    message: "Group renamed successfully",
  });
});

const deleteChat = TryCatch(async (req, res, next) => {
  const chatId = req.params.id;

  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: { members: true },
  });

  if (!chat) return next(new ErrorHandler("Chat not found", 404));

  const memberIds = chat.members.map((m) => m.userId);

  if (chat.groupChat && chat.creatorId.toString() !== req.user.toString())
    return next(
      new ErrorHandler("You are not allowed to delete the group", 403)
    );

  if (!chat.groupChat && !memberIds.map(String).includes(req.user.toString())) {
    return next(
      new ErrorHandler("You are not allowed to delete the chat", 403)
    );
  }

  const chatMessages = await prisma.message.findMany({
    where: { chatId },
    select: { attachments: true },
  });

  const public_ids = [];

  chatMessages.forEach(({ attachments }) => {
    if (Array.isArray(attachments) && attachments.length > 0) {
      attachments.forEach(({ public_id }) => public_ids.push(public_id));
    }
  });

  await Promise.all([
    deletFilesFromCloudinary(public_ids),
    prisma.message.deleteMany({ where: { chatId } }),
    prisma.chat.delete({ where: { id: chatId } }),
  ]);

  emitEvent(req, REFETCH_CHATS, memberIds);

  return res.status(200).json({
    success: true,
    message: "Chat deleted successfully",
  });
});

const getMessages = TryCatch(async (req, res, next) => {
  const chatId = req.params.id;
  const { page = 1 } = req.query;

  const resultPerPage = 20;
  const skip = (page - 1) * resultPerPage;

  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: { members: true },
  });

  if (!chat) return next(new ErrorHandler("Chat not found", 404));

  const memberIds = chat.members.map((m) => m.userId.toString());

  if (!memberIds.includes(req.user.toString()))
    return next(
      new ErrorHandler("You are not allowed to access this chat", 403)
    );

  const [messages, totalMessagesCount] = await Promise.all([
    prisma.message.findMany({
      where: { chatId },
      orderBy: { createdAt: "desc" },
      skip,
      take: resultPerPage,
      include: { sender: { select: { id: true, name: true, avatarUrl: true } } },
    }),
    prisma.message.count({ where: { chatId } }),
  ]);

  const transformedMessages = messages.map((m) => ({
    _id: m.id,
    content: m.content,
    attachments: m.attachments,
    chat: m.chatId,
    createdAt: m.createdAt,
    sender: {
      _id: m.sender.id,
      name: m.sender.name,
      avatar: m.sender.avatarUrl,
    },
  }));

  const totalPages = Math.ceil(totalMessagesCount / resultPerPage) || 0;

  return res.status(200).json({
    success: true,
    messages: transformedMessages.reverse(),
    totalPages,
  });
});

export {
  newGroupChat,
  getMyChats,
  getMyGroups,
  addMembers,
  removeMember,
  leaveGroup,
  sendAttachments,
  getChatDetails,
  renameGroup,
  deleteChat,
  getMessages,
};
