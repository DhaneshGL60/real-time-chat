import bcryptjs from "bcryptjs";
import { NEW_REQUEST, REFETCH_CHATS } from "../constants/events.js";
import { getOtherMember } from "../lib/helper.js";
import { TryCatch } from "../middlewares/error.js";
import prisma from "../utils/prisma.js";

import {
  cookieOptions,
  emitEvent,
  sendToken,
  uploadFilesToCloudinary,
} from "../utils/features.js";
import { ErrorHandler } from "../utils/utility.js";
import { v2 as cloudinary } from "cloudinary";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";

const newUser = TryCatch(async (req, res, next) => {
  const { email, name, password, bio, code } = req.body;
  console.log(email, name, password, bio, code);
  let present = await prisma.code.findUnique({ where: { email } });
  if (present) {
    if (present.code !== code.toString()) {
      return res.status(400).send("Incorrect code");
    } else {
      const file = req.file;

      if (!file) return next(new ErrorHandler("Please Upload Avatar"));

      const result = await uploadFilesToCloudinary([file]);

      const hashedPassword = await bcryptjs.hash(password, 10);

      const user = await prisma.user.create({
        data: {
          email,
          bio,
          name,
          password: hashedPassword,
          avatarPublicId: result[0].public_id,
          avatarUrl: result[0].url,
        },
      });

      const { password: _pw, ...safeUser } = user;
      sendToken(res, { ...safeUser, _id: user.id }, 201, "User created");
    }
  }
});

const login = TryCatch(async (req, res, next) => {
  const { email, password } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });

  if (!user) return next(new ErrorHandler("Invalid name or Password", 404));

  const isMatch = await bcryptjs.compare(password, user.password);

  if (!isMatch) return next(new ErrorHandler("Invalid name or Password", 404));
  const { password: _pw, ...safeUser } = user;
  sendToken(res, { ...safeUser, _id: user.id }, 200, `Welcome Back, ${user.name}`);
});

const profile = async (req, res, next) => {
  try {
    const { name, password, bio, email } = req.body;
    let user = await prisma.user.findUnique({ where: { email } });

    if (!user) {
      res.status(400).send("User not found");
      return;
    }

    const file = req.file;
    let avatarData = {};

    if (file) {
      const result = await uploadFilesToCloudinary([file]);
      avatarData = {
        avatarPublicId: result[0].public_id,
        avatarUrl: result[0].url,
      };
    }

    const hashedPassword = await bcryptjs.hash(password, 10);

    user = await prisma.user.update({
      where: { email },
      data: {
        name,
        bio,
        password: hashedPassword,
        ...avatarData,
      },
    });

    const { password: _pw, ...safeUser } = user;
    sendToken(res, { ...safeUser, _id: user.id }, 200, "User profile updated");
  } catch (error) {
    console.log(error);
  }
};

const getMyProfile = TryCatch(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.user } });
  if (!user) return next(new ErrorHandler("User not found", 404));

  const { password: _pw, ...safeUser } = user;
  res.status(200).json({
    success: true,
    user: { ...safeUser, _id: user.id },
  });
});

const logout = TryCatch(async (req, res) => {
  return res
    .status(200)
    .cookie("chat-token", "", { ...cookieOptions, maxAge: 0 })
    .json({
      success: true,
      message: "Logged out successfully",
    });
});

const searchUser = TryCatch(async (req, res) => {
  const { email = "" } = req.query;

  const myChats = await prisma.chat.findMany({
    where: { groupChat: false, members: { some: { userId: req.user } } },
    include: { members: true },
  });
  console.log(email, "gg");

  const allUsersFromMyChats = myChats.flatMap((chat) =>
    chat.members.map((m) => m.userId)
  );

  const excludeIds = [req.user, ...allUsersFromMyChats];

  const allUsersExceptMeAndFriends = await prisma.user.findMany({
    where: {
      id: { notIn: excludeIds },
      email: { contains: email },
    },
  });
  console.log(email, "gg");

  const users = allUsersExceptMeAndFriends.map(({ id, name, avatarUrl, email }) => ({
    _id: id,
    name,
    avatar: avatarUrl,
    email,
  }));

  return res.status(200).json({
    success: true,
    users,
  });
});

const sendFriendRequest = TryCatch(async (req, res, next) => {
  const { userId } = req.body;

  const request = await prisma.request.findFirst({
    where: {
      OR: [
        { senderId: req.user, receiverId: userId },
        { senderId: userId, receiverId: req.user },
      ],
    },
  });

  if (request) return next(new ErrorHandler("Request already sent", 400));

  await prisma.request.create({
    data: {
      senderId: req.user,
      receiverId: userId,
    },
  });

  emitEvent(req, NEW_REQUEST, [userId]);

  return res.status(200).json({
    success: true,
    message: "Friend Request Sent",
  });
});

const acceptFriendRequest = TryCatch(async (req, res, next) => {
  const { requestId, accept } = req.body;

  const request = await prisma.request.findUnique({
    where: { id: requestId },
    include: { sender: true, receiver: true },
  });

  if (!request) return next(new ErrorHandler("Request not found", 404));

  if (request.receiver.id.toString() !== req.user.toString())
    return next(
      new ErrorHandler("You are not authorized to accept this request", 401)
    );

  if (!accept) {
    await prisma.request.delete({ where: { id: requestId } });

    return res.status(200).json({
      success: true,
      message: "Friend Request Rejected",
    });
  }

  const members = [request.sender.id, request.receiver.id];

  const chat = await prisma.chat.create({
    data: {
      name: `${request.sender.name}-${request.receiver.name}`,
    },
  });

  await Promise.all([
    prisma.chatMember.createMany({
      data: members.map((userId) => ({ chatId: chat.id, userId })),
    }),
    prisma.request.delete({ where: { id: requestId } }),
  ]);

  emitEvent(req, REFETCH_CHATS, members);

  return res.status(200).json({
    success: true,
    message: "Friend Request Accepted",
    senderId: request.sender.id,
  });
});

const getMyNotifications = TryCatch(async (req, res) => {
  const requests = await prisma.request.findMany({
    where: { receiverId: req.user },
    include: { sender: true },
  });

  const allRequests = requests.map(({ id, sender }) => ({
    _id: id,
    sender: {
      _id: sender.id,
      name: sender.name,
      avatar: sender.avatarUrl,
    },
  }));

  return res.status(200).json({
    success: true,
    allRequests,
  });
});

const getMyFriends = TryCatch(async (req, res) => {
  const chatId = req.query.chatId;

  const chats = await prisma.chat.findMany({
    where: { members: { some: { userId: req.user } }, groupChat: false },
    include: { members: { include: { user: true } } },
  });

  const friends = chats.map(({ members }) => {
    const memberUsers = members.map((m) => ({
      _id: m.user.id,
      name: m.user.name,
      avatar: { url: m.user.avatarUrl },
    }));
    const otherUser = getOtherMember(memberUsers, req.user);

    return {
      _id: otherUser._id,
      name: otherUser.name,
      avatar: otherUser.avatar.url,
    };
  });

  if (chatId) {
    const chat = await prisma.chat.findUnique({
      where: { id: chatId },
      include: { members: true },
    });

    const chatMemberIds = chat.members.map((m) => m.userId.toString());

    const availableFriends = friends.filter(
      (friend) => !chatMemberIds.includes(friend._id.toString())
    );

    return res.status(200).json({
      success: true,
      friends: availableFriends,
    });
  } else {
    return res.status(200).json({
      success: true,
      friends,
    });
  }
});

const google = async (req, res, next) => {
  const { email, name, googlePhotoUrl } = req.body;
  try {
    const user = await prisma.user.findUnique({ where: { email } });

    if (user) {
      const { password: _pw, ...safeUser } = user;
      sendToken(res, { ...safeUser, _id: user.id }, 200, `Welcome Back, ${name}`);
    } else {
      const generatedPassword =
        Math.random().toString(36).slice(-8) +
        Math.random().toString(36).slice(-8);
      const hashedPassword = bcryptjs.hashSync(generatedPassword, 10);

      const result = await cloudinary.uploader.upload(googlePhotoUrl, {
        resource_type: "image",
      });

      const newUserName =
        name.toLowerCase().split(" ").join("") +
        Math.random().toString(9).slice(-4);

      const createdUser = await prisma.user.create({
        data: {
          name: newUserName,
          email,
          password: hashedPassword,
          avatarPublicId: result.public_id,
          avatarUrl: result.secure_url,
        },
      });

      const token = jwt.sign(
        { id: createdUser.id, isAdmin: createdUser.isAdmin },
        process.env.JWT_SECRET
      );
      const { password, ...rest } = createdUser;
      res
        .status(200)
        .cookie("access_token", token, {
          httpOnly: true,
        })
        .json(rest);
    }
  } catch (error) {
    next(error);
  }
};

const mail = async (req, res) => {
  const { email } = req.body;
  const code = Math.floor(1000 + Math.random() * 9000);

  try {
    let present = await prisma.code.findUnique({ where: { email } });

    if (present) {
      await prisma.code.update({
        where: { email },
        data: { code: code.toString() },
      });
    } else {
      await prisma.code.create({ data: { email, code: code.toString() } });
    }

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });

    const info = await transporter.sendMail({
      from: '"note-hub" <gldhanesh22@gmail.com>',
      to: email,
      subject: "Verification Code",
      html: `<div style='font-family: Arial, sans-serif; font-size: 20px; color: #333; background-color: #f7f7f7; padding: 20px; border-radius: 5px;'>
        <h3 style="color: rgb(8, 56, 188)">Please enter the verification code</h3>
        <hr>
        <h4>Hi</h4>
        <p>
          Please use the following 4-digit code to verify your email address:
          <br>
          <b>${code}</b>
          <br>
        </p>
        <div style="margin-top: 20px;">
          <h5>Best Regards</h5>
        </div>
      </div>`,
    });

    res.status(200).json({ success: "Email sent successfully" });
  } catch (error) {
    console.error("Error sending email:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export {
  profile,
  google,
  acceptFriendRequest,
  getMyFriends,
  getMyNotifications,
  getMyProfile,
  login,
  logout,
  newUser,
  searchUser,
  sendFriendRequest,
  mail,
};
