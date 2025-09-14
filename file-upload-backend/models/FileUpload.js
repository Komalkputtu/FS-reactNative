const { Sequelize, DataTypes } = require('sequelize');

// Initialize SQLite database
const sequelize = new Sequelize({
  dialect: 'sqlite',
  storage: './database.sqlite',
  logging: false,
});

// Define FileUpload model
const FileUpload = sequelize.define('FileUpload', {
  id: {
    type: DataTypes.STRING,
    primaryKey: true,
  },
  fileName: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  fileSize: {
    type: DataTypes.BIGINT,
    allowNull: false,
  },
  totalChunks: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  uploadedChunks: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
  },
  status: {
    type: DataTypes.ENUM('uploading', 'completed', 'failed'),
    defaultValue: 'uploading',
  },
  filePath: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  completedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
});

// Initialize database
async function initDatabase() {
  try {
    await sequelize.sync();
    console.log('Database synchronized');
  } catch (error) {
    console.error('Error synchronizing database:', error);
  }
}

module.exports = { FileUpload, initDatabase, sequelize };
