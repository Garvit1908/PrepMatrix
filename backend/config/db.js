const mongoose = require("mongoose");
require("dotenv").config();

const dbconnect = async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 8000
        });
        console.log("MongoDB Atlas connected successfully");
    } catch (err) {
        console.error("MongoDB Atlas connection error:", err.message);
        throw err;
    }
};

mongoose.connection.on("error", (err) => {
    console.error("Mongoose runtime connection error:", err.message);
});

mongoose.connection.on("disconnected", () => {
    console.warn("Mongoose connection disconnected");
});

module.exports = dbconnect;