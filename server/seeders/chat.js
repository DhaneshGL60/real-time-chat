import { faker, simpleFaker } from "@faker-js/faker";
import prisma from "../utils/prisma.js";

const createSingleChats = async (numChats) => {
  try {
    const users = await prisma.user.findMany({ select: { id: true } });

    const chatsPromise = [];

    for (let i = 0; i < users.length; i++) {
      for (let j = i + 1; j < users.length; j++) {
        chatsPromise.push(
          prisma.chat.create({
            data: {
              name: faker.lorem.words(2),
              members: {
                create: [
                  { userId: users[i].id },
                  { userId: users[j].id },
                ],
              },
            },
          })
        );
      }
    }

    await Promise.all(chatsPromise);

    process.exit();
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
};

const createGroupChats = async (numChats) => {
  try {
    const users = await prisma.user.findMany({ select: { id: true } });

    const chatsPromise = [];

    for (let i = 0; i < numChats; i++) {
      const numMembers = simpleFaker.number.int({ min: 3, max: users.length });
      const members = [];

      for (let i = 0; i < numMembers; i++) {
        const randomIndex = Math.floor(Math.random() * users.length);
        const randomUser = users[randomIndex];

        if (!members.includes(randomUser)) {
          members.push(randomUser);
        }
      }

      const chat = prisma.chat.create({
        data: {
          groupChat: true,
          name: faker.lorem.words(1),
          creatorId: members[0].id,
          members: {
            create: members.map((m) => ({ userId: m.id })),
          },
        },
      });

      chatsPromise.push(chat);
    }

    await Promise.all(chatsPromise);

    process.exit();
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
};

const createMessages = async (numMessages) => {
  try {
    const users = await prisma.user.findMany({ select: { id: true } });
    const chats = await prisma.chat.findMany({ select: { id: true } });

    const messagesPromise = [];

    for (let i = 0; i < numMessages; i++) {
      const randomUser = users[Math.floor(Math.random() * users.length)];
      const randomChat = chats[Math.floor(Math.random() * chats.length)];

      messagesPromise.push(
        prisma.message.create({
          data: {
            chatId: randomChat.id,
            senderId: randomUser.id,
            content: faker.lorem.sentence(),
          },
        })
      );
    }

    await Promise.all(messagesPromise);

    process.exit();
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
};

const createMessagesInAChat = async (chatId, numMessages) => {
  try {
    const users = await prisma.user.findMany({ select: { id: true } });

    const messagesPromise = [];

    for (let i = 0; i < numMessages; i++) {
      const randomUser = users[Math.floor(Math.random() * users.length)];

      messagesPromise.push(
        prisma.message.create({
          data: {
            chatId: chatId,
            senderId: randomUser.id,
            content: faker.lorem.sentence(),
          },
        })
      );
    }

    await Promise.all(messagesPromise);

    process.exit();
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
};

export {
  createGroupChats,
  createMessages,
  createMessagesInAChat,
  createSingleChats,
};
