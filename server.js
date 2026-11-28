import express from 'express';
import Database from 'better-sqlite3';

const app = express();

// Allow requests from the React frontend
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', 'http://localhost:3000');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
  res.header('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.json());
app.get('/', (req, res) => {
  return res.status(200).send({'message': 'SHIPTIVITY API. Read documentation to see API docs'});
});

// We are keeping one connection alive for the rest of the life application for simplicity
const db = new Database('./clients.db');

// Don't forget to close connection when server gets terminated
const closeDb = () => db.close();
process.on('SIGTERM', closeDb);
process.on('SIGINT', closeDb);

/**
 * Validate id input
 * @param {any} id
 */
const validateId = (id) => {
  if (Number.isNaN(id)) {
    return {
      valid: false,
      messageObj: {
      'message': 'Invalid id provided.',
      'long_message': 'Id can only be integer.',
      },
    };
  }
  const client = db.prepare('select * from clients where id = ? limit 1').get(id);
  if (!client) {
    return {
      valid: false,
      messageObj: {
      'message': 'Invalid id provided.',
      'long_message': 'Cannot find client with that id.',
      },
    };
  }
  return {
    valid: true,
  };
}

/**
 * Validate priority input
 * @param {any} priority
 */
const validatePriority = (priority) => {
  if (Number.isNaN(priority)) {
    return {
      valid: false,
      messageObj: {
      'message': 'Invalid priority provided.',
      'long_message': 'Priority can only be positive integer.',
      },
    };
  }
  return {
    valid: true,
  }
}

/**
 * Get all of the clients. Optional filter 'status'
 * GET /api/v1/clients?status={status} - list all clients, optional parameter status: 'backlog' | 'in-progress' | 'complete'
 */
app.get('/api/v1/clients', (req, res) => {
  const status = req.query.status;
  if (status) {
    // status can only be either 'backlog' | 'in-progress' | 'complete'
    if (status !== 'backlog' && status !== 'in-progress' && status !== 'complete') {
      return res.status(400).send({
        'message': 'Invalid status provided.',
        'long_message': 'Status can only be one of the following: [backlog | in-progress | complete].',
      });
    }
    const clients = db.prepare('select * from clients where status = ?').all(status);
    return res.status(200).send(clients);
  }
  const statement = db.prepare('select * from clients');
  const clients = statement.all();
  return res.status(200).send(clients);
});

/**
 * Get a client based on the id provided.
 * GET /api/v1/clients/{client_id} - get client by id
 */
app.get('/api/v1/clients/:id', (req, res) => {
  const id = parseInt(req.params.id , 10);
  const { valid, messageObj } = validateId(id);
  if (!valid) {
    res.status(400).send(messageObj);
  }
  return res.status(200).send(db.prepare('select * from clients where id = ?').get(id));
});

/**
 * Update client information based on the parameters provided.
 * When status is provided, the client status will be changed
 * When priority is provided, the client priority will be changed with the rest of the clients accordingly
 * Note that priority = 1 means it has the highest priority (should be on top of the swimlane).
 * No client on the same status should not have the same priority.
 * This API should return list of clients on success
 *
 * PUT /api/v1/clients/{client_id} - change the status of a client
 *    Data:
 *      status (optional): 'backlog' | 'in-progress' | 'complete',
 *      priority (optional): integer,
 *
 */
app.put('/api/v1/clients/:id', (req, res) => {
  const id = parseInt(req.params.id , 10);
  const { valid, messageObj } = validateId(id);
  if (!valid) {
    res.status(400).send(messageObj);
  }

  let { status, priority } = req.body;
  let clients = db.prepare('select * from clients').all();
  const client = clients.find(client => client.id === id);


  /* ---------- Update code below ----------*/

  // Validate status
  if (status !== undefined &&
      !['backlog', 'in-progress', 'complete'].includes(status)) {
    return res.status(400).send({
      message: 'Invalid status provided.',
      long_message: 'Status can only be backlog, in-progress or complete.',
    });
  }

  // Validate priority
  if (priority !== undefined &&
      (!Number.isInteger(priority) || priority < 1)) {
    return res.status(400).send({
      message: 'Invalid priority provided.',
      long_message: 'Priority must be a positive integer.',
    });
  }

  // Determine the new status
  const newStatus = status === undefined ? client.status : status;

  // Get clients in the current lane, excluding the moving client
  const sourceClients = db.prepare(
    'SELECT * FROM clients WHERE status = ? ORDER BY priority ASC, id ASC'
  ).all(client.status).filter(c => c.id !== id);

  // Get clients in the destination lane
  let targetClients;

  if (newStatus === client.status) {
    targetClients = sourceClients;
  } else {
    targetClients = db.prepare(
      'SELECT * FROM clients WHERE status = ? ORDER BY priority ASC, id ASC'
    ).all(newStatus);
  }

  // Determine where the client should be inserted
  let insertAt;

  if (priority !== undefined) {
    insertAt = Math.min(priority - 1, targetClients.length);
  } else {
    // If status changes without a priority, append to the bottom
    insertAt = targetClients.length;
  }

  // Insert the client at the requested position
  targetClients.splice(insertAt, 0, client);

  // Save all changes together in a database transaction
  const updateClients = db.transaction(() => {

    // Reorder the previous lane if the client moved out
    if (newStatus !== client.status) {
      sourceClients.forEach((c, index) => {
        db.prepare(
          'UPDATE clients SET priority = ? WHERE id = ?'
        ).run(index + 1, c.id);
      });
    }

    // Update status and priority for every client in the destination lane
    targetClients.forEach((c, index) => {
      db.prepare(
        'UPDATE clients SET status = ?, priority = ? WHERE id = ?'
      ).run(newStatus, index + 1, c.id);
    });
  });

  updateClients();

  // Return the updated clients
  clients = db.prepare(
    'SELECT * FROM clients ORDER BY status, priority'
  ).all();



  return res.status(200).send(clients);
});

app.listen(3001);
console.log('app running on port ', 3001);
