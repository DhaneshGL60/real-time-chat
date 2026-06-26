import { PrismaClient } from "@prisma/client";

// Single shared Prisma client instance for the whole app.
// This replaces the individual mongoose models (User, Chat, Message, Request, Code).
const prisma = new PrismaClient();

export default prisma;
