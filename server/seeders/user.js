import { faker } from "@faker-js/faker";
import prisma from "../utils/prisma.js";

const createUser = async (numUsers) => {
  try {
    const usersPromise = [];

    for (let i = 0; i < numUsers; i++) {
      const tempUser = prisma.user.create({
        data: {
          name: faker.person.fullName(),
          bio: faker.lorem.sentence(10),
          password: "password",
          email: faker.internet.email(),
          avatarUrl: faker.image.avatar(),
          avatarPublicId: faker.system.fileName(),
        },
      });
      usersPromise.push(tempUser);
    }

    await Promise.all(usersPromise);

    process.exit(1);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
};

export { createUser };
