import jwt from "jsonwebtoken";
import { TryCatch } from "../middlewares/error.js";
import { ErrorHandler } from "../utils/utility.js";
import { cookieOptions } from "../utils/features.js";
import { adminSecretKey } from "../index.js";
import prisma from "../utils/prisma.js";

const adminLogin = TryCatch(async (req, res, next) => {
  const { secretKey } = req.body;

  const isMatched = secretKey === adminSecretKey;

  if (!isMatched) return next(new ErrorHandler("Invalid Admin Key", 401));

  const token = jwt.sign(secretKey, process.env.JWT_SECRET);

  return res
    .status(200)
    .cookie("chattu-admin-token", token, {
      ...cookieOptions,
      maxAge: 1000 * 60 * 15,
    })
    .json({
      success: true,
      message: "Authenticated Successfully, Welcome BOSS",
    });
});

const adminLogout = TryCatch(async (req, res, next) => {
  return res
    .status(200)
    .cookie("chattu-admin-token", "", {
      ...cookieOptions,
      maxAge: 0,
    })
    .json({
      success: true,
      message: "Logged Out Successfully",
    });
});

const getAdminData = TryCatch(async (req, res, next) => {
  return res.status(200).json({
    admin: true,
  });
});

const allUsers = TryCatch(async (req, res) => {
  const users = await prisma.user.findMany();

  const transformedUsers = await Promise.all(
    users.map(async ({ id, name, email, avatarUrl }) => {
      const [groups, friends] = await Promise.all([
        prisma.chatMember.count({
          where: { userId: id, chat: { groupChat: true } },
        }),
        prisma.chatMember.count({
          where: { userId: id, chat: { groupChat: false } },
        }),
      ]);

      return {
        name,
        email,
        avatar: avatarUrl,
        _id: id,
        groups,
        friends,
      };
    })
  );

  return res.status(200).json({
    status: "success",
    users: transformedUsers,
  });
});

const allChats = TryCatch(async (req, res) => {
  const chats = await prisma.chat.findMany({
    include: {
      members: { include: { user: true } },
      creator: true,
    },
  });

  const transformedChats = await Promise.all(
    chats.map(async ({ members, id, groupChat, name, creator }) => {
      const totalMessages = await prisma.message.count({
        where: { chatId: id },
      });

      return {
        _id: id,
        groupChat,
        name,
        avatar: members.slice(0, 3).map((m) => m.user.avatarUrl),
        members: members.map(({ user }) => ({
          _id: user.id,
          name: user.name,
          avatar: user.avatarUrl,
        })),
        creator: {
          name: creator?.name || "None",
          avatar: creator?.avatarUrl || "",
        },
        totalMembers: members.length,
        totalMessages,
      };
    })
  );

  return res.status(200).json({
    status: "success",
    chats: transformedChats,
  });
});

const allMessages = async (req, res) => {
  try {
    const messages = await prisma.message.findMany({
      include: {
        sender: true,
        chat: true,
      },
    });

    const transformedMessages = messages.map(
      ({ content, attachments, id, sender, createdAt, chat }) => ({
        _id: id,
        attachments,
        content,
        createdAt,
        chat: chat.id,
        groupChat: chat.groupChat,
        sender: {
          _id: sender.id,
          name: sender.name,
          avatar: sender.avatarUrl,
        },
      })
    );

    return res.status(200).json({
      success: true,
      messages: transformedMessages,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch messages",
    });
  }
};

const getDashboardStats = TryCatch(async (req, res) => {
  const [groupsCount, usersCount, messagesCount, totalChatsCount] =
    await Promise.all([
      prisma.chat.count({ where: { groupChat: true } }),
      prisma.user.count(),
      prisma.message.count(),
      prisma.chat.count(),
    ]);

  const today = new Date();

  const last7Days = new Date();
  last7Days.setDate(last7Days.getDate() - 7);

  const [last7DaysMessages, last7DaysChats, last7DaysUsers] =
    await Promise.all([
      prisma.message.findMany({
        where: { createdAt: { gte: last7Days, lte: today } },
        select: { createdAt: true },
      }),
      prisma.chat.findMany({
        where: { createdAt: { gte: last7Days, lte: today } },
        select: { createdAt: true },
      }),
      prisma.user.findMany({
        where: { createdAt: { gte: last7Days, lte: today } },
        select: { createdAt: true },
      }),
    ]);

  const messages = new Array(7).fill(0);
  const chats = new Array(7).fill(0);
  const users = new Array(7).fill(0);

  const dayInMiliseconds = 1000 * 60 * 60 * 24;

  last7DaysMessages.forEach((message) => {
    const indexApprox =
      (today.getTime() - message.createdAt.getTime()) / dayInMiliseconds;
    const index = Math.floor(indexApprox);

    messages[6 - index]++;
  });

  last7DaysChats.forEach((chat) => {
    const indexApprox =
      (today.getTime() - chat.createdAt.getTime()) / dayInMiliseconds;
    const index = Math.floor(indexApprox);

    chats[6 - index]++;
  });

  last7DaysUsers.forEach((user) => {
    const indexApprox =
      (today.getTime() - user.createdAt.getTime()) / dayInMiliseconds;
    const index = Math.floor(indexApprox);

    users[6 - index]++;
  });

  const stats = {
    groupsCount,
    usersCount,
    messagesCount,
    totalChatsCount,
    messagesChart: messages,
    chatsChart: chats,
    usersChart: users,
  };

  return res.status(200).json({
    success: true,
    stats,
  });
});

export {
  allUsers,
  allChats,
  allMessages,
  getDashboardStats,
  adminLogin,
  adminLogout,
  getAdminData,
};
