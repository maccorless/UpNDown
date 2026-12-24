//! Standard solitaire (cards 2 to 99, a hand of 7 or 8, set by the network) and a value network for it.
//! The network judges an AFTERSTATE: the position just after a card is played and before the next is drawn, so
//! nothing about the order of the draw pile can reach it, only which cards are still unseen.
pub mod cost;
pub mod game;
pub mod net;
pub mod plain;
pub mod quick;
pub mod rng;
pub mod search;
pub mod selfplay;
