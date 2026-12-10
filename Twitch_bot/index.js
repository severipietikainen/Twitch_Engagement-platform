
const fs = require('fs');
const path = require('path');
const gameQueue = require('./gameQueue');  
const { startOverlayServer } = require('./overlayServer');
const OVERLAY_PORT = 3000;

const lockFile = path.join(__dirname, '.bot.lock');
const database = require('./db'); // Import the database module
const { coinFlip } = require('./games/coinFlip'); // Import the games module
const MIN_BET = 10; // Minimum bet amount for the coin flip game
const MAX_BET = 100000; // Maximum bet amount for the coin flip game
const COIN_ANIMATION_MS = 4000; 
const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000; 
const DAILY_BONUS_POINTS = 100; 
const { levelFromXp, levelUpBonus, xpForLevel } = require('./levelConfig');

function isProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return false;
  }
}

function releaseLock() {
  try {
    if (fs.existsSync(lockFile)) {
      const currentPid = Number(fs.readFileSync(lockFile, 'utf8').trim());
      if (currentPid === process.pid) {
        fs.unlinkSync(lockFile);
      }
    }
  } catch (error) {
    
  }
}

function acquireLock() {
  try {
    if (fs.existsSync(lockFile)) {
      const existingPid = Number(fs.readFileSync(lockFile, 'utf8').trim());
      if (existingPid && existingPid !== process.pid && isProcessRunning(existingPid)) {
        console.error(`Bot already running with PID ${existingPid}. Only one instance is allowed.`);
        process.exit(1);
      }

      fs.unlinkSync(lockFile);
    }

    fs.writeFileSync(lockFile, String(process.pid), 'utf8');
  } catch (error) {
    console.error('Unable to create bot lock file:', error.message);
    process.exit(1);
  }
}

acquireLock();
process.on('exit', releaseLock);
process.on('SIGINT', () => {
  releaseLock();
  process.exit(0);
});
process.on('SIGTERM', () => {
  releaseLock();
  process.exit(0);
});

require('dotenv').config(); // reads the .env file and adds its values to process.env
const tmi = require('tmi.js'); // Twitch chat library


// Create a tmi client using the credentials read from .env.
const client = new tmi.Client({
  options: { debug: true }, // prints connection status to the console (handy during development)
  identity: {
    username: process.env.TWITCH_BOT_USERNAME,
    password: process.env.TWITCH_OAUTH_TOKEN, // must start with the "oauth:" prefix
  },
  channels: [process.env.TWITCH_CHANNEL], // which channel(s) to join
});


  const overlay = startOverlayServer(OVERLAY_PORT);

  
  const commands = new Map(); 
  commands.set('hello', handleHello);
  commands.set('points', handlePoints);
  commands.set('givepoints', handleGivePoints);
  commands.set('coin', handleCoinFlip);
  commands.set('level', handleLevel);
  commands.set('daily', handleDaily);
  commands.set('overlaytest', handleOverlayTest);


function handleOverlayTest(channel, tags, args) {
  overlay.broadcast({ type: 'test', text: `hello from ${tags.username}` });
}

function handleDaily(channel, tags, args) {
    const username = tags.username;
    const user = database.createOrGetUser(username);

    const cutoff = new Date(Date.now() - DAILY_COOLDOWN_MS).toISOString();

    const updatedUser = database.recordDaily({ userId: user.id, amount: DAILY_BONUS_POINTS, cutoff });

    if (updatedUser === null) {
      client.say(channel, `${username}, you have already claimed your daily points`);
      return;
    }

    client.say(channel, `${username}, you have claimed your daily ${DAILY_BONUS_POINTS} points! You now have ${updatedUser.total_points} points.`);
  }


  function handleLevel(channel, tags, args) {
    const username = tags.username;
    const user = database.createOrGetUser(username);
    const level = levelFromXp(user.total_xp);
    

    const xpToNext = xpForLevel(level + 1) - user.total_xp;
    client.say(channel, `${username}, level ${level} · ${xpToNext} XP to level ${level + 1}`)

  }

  function checkLevelUp(channel, username, userBefore, userAfter) {
    const fromLevel = levelFromXp(userBefore.total_xp);
    const toLevel = levelFromXp(userAfter.total_xp);
    if (toLevel <= fromLevel) return;

    let bonus = 0;
    for (let level = fromLevel + 1; level <= toLevel; level++) {
    bonus += levelUpBonus(level);
    }

    database.recordLevelUp({ userId: userAfter.id, fromLevel, toLevel, bonus });
    client.say(channel, `${username} reached level ${toLevel}! Bonus +${bonus} points.`);
  } 


  function handleCoinFlip(channel, tags, args) {
    const username = tags.username;
    const [amountText] = args;
    const amount = Number(amountText);
    const user = database.createOrGetUser(username);

    if (!Number.isSafeInteger(amount) || amount < MIN_BET || amount > MAX_BET) {
      client.say(channel, `${username}, please provide a valid bet amount between ${MIN_BET} and ${MAX_BET}.`);
      return;
    }

    const updatedUser = database.spendUserPoints(username, amount);
    
    if (updatedUser === null) {
      client.say(channel, `${username}, you do not have enough points to spend. You currently have ${user.total_points} points.`);
      return;
    }

    const game = coinFlip(amount);

      gameQueue.enqueue({
    durationMs: COIN_ANIMATION_MS,
    onStart: () => {
      overlay.broadcast({
        type: 'coin_flip',
        username,
        bet: game.bet,
        result: game.result,
        payout: game.payout,
      });
    },
    onDone: () => {
      // Fetch fresh state here: earlier queued games of the same user may have changed XP.
      const userBefore = database.createOrGetUser(username);

      database.recordGameResult({
        userId: user.id,
        gameName: 'coin_flip',
        result: game.result,
        stake: game.bet,
        payout: game.payout,
        xp: game.xp,
      });

      const userAfter = database.createOrGetUser(username);

      // your existing win/lose chat message here, e.g.:
      if (game.result === 'win') {
        client.say(channel, `${username}, you won ${game.payout} points! You now have ${userAfter.total_points} points.`);
      } else {
        client.say(channel, `${username}, you lost ${game.bet} points. You now have ${userAfter.total_points} points.`);
      }

      checkLevelUp(channel, username, userBefore, userAfter);
    },
    });
  }

  function handlePoints(channel, tags, args) {
    const username = tags.username;
    const user = database.createOrGetUser(username);
    client.say(channel, `${username}, you have ${user.total_points} points and ${user.total_xp} XP.`);
  }

  function handleGivePoints(channel, tags, args) {
    const username = tags.username;
    const [target, amountText] = args;
    const amount = Number(amountText);    
    
    if (username.toLowerCase() !== process.env.TWITCH_CHANNEL.toLowerCase()) {      
      return;
    }

    if (!Number.isInteger(amount) || amount <= 0) {
      client.say(channel, `${username}, please provide a valid positive integer for the points.`);
      return;
    }

    const cleantarget = target.replace('@', ''); // Remove @ if the user mentioned someone
    const updatedUser = database.addUserPoints(cleantarget, amount);

    if (updatedUser === null) {
      client.say(channel, `${username}, user ${cleantarget} not found in the database.`);
      return;
    }
    client.say(channel, `${cleantarget} has been given ${amount} points. They now have ${updatedUser.total_points} points`);
  }

  function handleHello(channel, tags, args) {
    
      client.say(channel, `Hello, ${tags['display-name']}! You have set a command`);
    
  }






// client.on('message', ...) registers an event listener.
// This function runs EVERY TIME a new message arrives in chat.
client.on('message', (channel, tags, message, self) => {
  // self is true if the bot itself sent the message - these are ignored,
  // otherwise the bot could end up reacting to its own messages endlessly.
  if (self) return;

  const text = message.trim().toLowerCase();
  const command = text.startsWith('!') ? text.split(' ')[0] : null; // the first word is the command, the rest are arguments
  console.log(`[${channel}] ${tags['display-name']}: ${message}`);


  if (!command) {
    return; // not a command, ignore it
  }

  const [word, ...args] = text.split(/\s+/);
  const name = word.slice(1);
  const handler = commands.get(name);  
  

  if (!handler) {
    return; // no handler for this command, ignore it
  }

  try {
  handler(channel, tags, args);
  } catch (error) {
  console.error('Command failed:', name, error);
  }


});

client.connect().catch(error => {
  console.error('Failed to establish connection:', error);
});






 


  

 
  
  








