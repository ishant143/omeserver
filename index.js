const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

// Waiting queue for users looking for a stranger
let waitingQueue = [];
// Active rooms mapping: roomId -> [socketId1, socketId2]
const rooms = new Map();
// User to room mapping
const userRooms = new Map();

// Health check endpoint
app.get('/', (req, res) => {
  res.json({ 
    status: 'ok', 
    message: 'OmeChat Signaling Server',
    connectedUsers: io.sockets.sockets.size,
    waitingUsers: waitingQueue.length,
    activeRooms: rooms.size
  });
});

io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);

  // User joins the queue to find a stranger
  socket.on('join-queue', () => {
    console.log(`${socket.id} joining queue`);
    
    // Remove from queue if already there
    waitingQueue = waitingQueue.filter(id => id !== socket.id);
    
    // Check if there's someone waiting
    if (waitingQueue.length > 0) {
      // Match with the first person in queue
      const partnerId = waitingQueue.shift();
      const roomId = `room_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      
      // Create room
      rooms.set(roomId, [socket.id, partnerId]);
      userRooms.set(socket.id, { roomId, partnerId });
      userRooms.set(partnerId, { roomId, partnerId: socket.id });
      
      // Join socket.io room
      socket.join(roomId);
      io.sockets.sockets.get(partnerId)?.join(roomId);
      
      console.log(`Matched ${socket.id} with ${partnerId} in ${roomId}`);
      
      // Notify both users - first user is the caller (makes offer)
      socket.emit('matched', { roomId, isCaller: true });
      io.to(partnerId).emit('matched', { roomId, isCaller: false });
    } else {
      // Add to waiting queue
      waitingQueue.push(socket.id);
      socket.emit('waiting');
      console.log(`${socket.id} added to queue. Queue size: ${waitingQueue.length}`);
    }
  });

  // Handle WebRTC offer
  socket.on('offer', ({ offer, roomId }) => {
    const userRoom = userRooms.get(socket.id);
    if (userRoom) {
      console.log(`Relaying offer from ${socket.id} to ${userRoom.partnerId}`);
      io.to(userRoom.partnerId).emit('offer', { offer, from: socket.id });
    }
  });

  // Handle WebRTC answer
  socket.on('answer', ({ answer, roomId }) => {
    const userRoom = userRooms.get(socket.id);
    if (userRoom) {
      console.log(`Relaying answer from ${socket.id} to ${userRoom.partnerId}`);
      io.to(userRoom.partnerId).emit('answer', { answer, from: socket.id });
    }
  });

  // Handle ICE candidates
  socket.on('ice-candidate', ({ candidate, roomId }) => {
    const userRoom = userRooms.get(socket.id);
    if (userRoom) {
      io.to(userRoom.partnerId).emit('ice-candidate', { candidate, from: socket.id });
    }
  });

  // User wants to skip to next stranger
  socket.on('next', () => {
    console.log(`${socket.id} wants next stranger`);
    cleanupUserConnection(socket);
    // Automatically rejoin queue
    socket.emit('disconnected-peer');
  });

  // Handle disconnection
  socket.on('disconnect', () => {
    console.log(`User disconnected: ${socket.id}`);
    cleanupUserConnection(socket);
  });

  function cleanupUserConnection(sock) {
    // Remove from waiting queue
    waitingQueue = waitingQueue.filter(id => id !== sock.id);
    
    // Cleanup room if in one
    const userRoom = userRooms.get(sock.id);
    if (userRoom) {
      const { roomId, partnerId } = userRoom;
      
      // Notify partner
      io.to(partnerId).emit('peer-disconnected');
      
      // Leave socket.io room
      sock.leave(roomId);
      io.sockets.sockets.get(partnerId)?.leave(roomId);
      
      // Cleanup mappings
      rooms.delete(roomId);
      userRooms.delete(sock.id);
      userRooms.delete(partnerId);
    }
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 OmeChat Signaling Server running on port ${PORT}`);
});
