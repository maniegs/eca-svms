import mongoose from "mongoose";
import { config } from "./config.js";
import { models } from "./models.js";

export async function connectDatabase(): Promise<void> {
  await mongoose.connect(config.mongoUri, {
    dbName: config.mongoDbName,
    autoIndex: false,
    serverSelectionTimeoutMS: 10_000,
  });

  await Promise.all(Object.values(models).map((model) => model.createIndexes()));
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
