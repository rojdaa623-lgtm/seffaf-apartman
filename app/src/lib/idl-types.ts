/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/seffaf_apartman.json`.
 */
export type SeffafApartman = {
  "address": "GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV",
  "metadata": {
    "name": "seffafApartman",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Seffaf Apartman: aidat kasasi, cogunluk onayli harcama"
  },
  "instructions": [
    {
      "name": "cancelProposal",
      "docs": [
        "Closes a proposal (withdrawn by its proposer, or expired without passing)."
      ],
      "discriminator": [
        106,
        74,
        128,
        146,
        19,
        65,
        39,
        23
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "apartment",
          "relations": [
            "proposal"
          ]
        },
        {
          "name": "proposal",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "castVote",
      "docs": [
        "A flat owner approves or rejects. One vote per flat."
      ],
      "discriminator": [
        20,
        212,
        15,
        189,
        69,
        180,
        69,
        151
      ],
      "accounts": [
        {
          "name": "voter",
          "writable": true,
          "signer": true
        },
        {
          "name": "apartment",
          "relations": [
            "proposal",
            "flat"
          ]
        },
        {
          "name": "proposal",
          "writable": true
        },
        {
          "name": "flat"
        },
        {
          "name": "voteRecord",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  111,
                  116,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "proposal"
              },
              {
                "kind": "account",
                "path": "flat.flatNo",
                "account": "flat"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "approve",
          "type": "bool"
        }
      ]
    },
    {
      "name": "createProposal",
      "docs": [
        "Opens a new proposal (payment, wallet change, manager change)."
      ],
      "discriminator": [
        132,
        116,
        68,
        174,
        216,
        160,
        198,
        22
      ],
      "accounts": [
        {
          "name": "proposer",
          "writable": true,
          "signer": true
        },
        {
          "name": "apartment",
          "writable": true
        },
        {
          "name": "proposal",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  112,
                  111,
                  115,
                  97,
                  108
                ]
              },
              {
                "kind": "account",
                "path": "apartment"
              },
              {
                "kind": "account",
                "path": "apartment.proposalCount",
                "account": "apartment"
              }
            ]
          }
        },
        {
          "name": "vault",
          "docs": [
            "Used to check the vault balance."
          ]
        },
        {
          "name": "proposerFlat",
          "docs": [
            "If the proposer is a flat owner, the proposer's flat."
          ],
          "optional": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": {
            "defined": {
              "name": "proposalKind"
            }
          }
        },
        {
          "name": "receiptHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "description",
          "type": "string"
        }
      ]
    },
    {
      "name": "executeProposal",
      "docs": [
        "Executes the proposal if it has enough approvals. Anyone can call it."
      ],
      "discriminator": [
        186,
        60,
        116,
        133,
        108,
        128,
        111,
        28
      ],
      "accounts": [
        {
          "name": "executor",
          "signer": true
        },
        {
          "name": "apartment",
          "writable": true,
          "relations": [
            "proposal"
          ]
        },
        {
          "name": "proposal",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "optional": true
        },
        {
          "name": "mint",
          "optional": true
        },
        {
          "name": "recipientToken",
          "writable": true,
          "optional": true
        },
        {
          "name": "targetFlat",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "finalizeSetup",
      "docs": [
        "Locks setup. From then on every change goes through a vote."
      ],
      "discriminator": [
        201,
        211,
        149,
        8,
        4,
        140,
        20,
        123
      ],
      "accounts": [
        {
          "name": "manager",
          "signer": true,
          "relations": [
            "apartment"
          ]
        },
        {
          "name": "apartment",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "initApartment",
      "docs": [
        "Creates the apartment and its shared vault. The total number of flats is fixed here."
      ],
      "discriminator": [
        178,
        159,
        33,
        168,
        59,
        75,
        62,
        94
      ],
      "accounts": [
        {
          "name": "creator",
          "docs": [
            "Whoever creates the apartment. Becomes the first manager."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "apartment",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  112,
                  97,
                  114,
                  116,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "creator"
              }
            ]
          }
        },
        {
          "name": "mint",
          "docs": [
            "Token used for dues (tTRY in the hackathon demo)."
          ]
        },
        {
          "name": "vault",
          "docs": [
            "Shared vault. Owned by the apartment PDA: no person holds its key."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "apartment"
              }
            ]
          }
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "name",
          "type": "string"
        },
        {
          "name": "totalFlats",
          "type": "u16"
        },
        {
          "name": "monthlyDues",
          "type": "u64"
        },
        {
          "name": "votingPeriod",
          "type": "i64"
        }
      ]
    },
    {
      "name": "payDues",
      "docs": [
        "Pays dues into the shared vault."
      ],
      "discriminator": [
        96,
        90,
        64,
        205,
        128,
        32,
        220,
        68
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "apartment",
          "relations": [
            "flat"
          ]
        },
        {
          "name": "flat",
          "writable": true
        },
        {
          "name": "mint"
        },
        {
          "name": "payerToken",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "registerFlat",
      "docs": [
        "Links a flat to a wallet (setup only, once per flat)."
      ],
      "discriminator": [
        33,
        223,
        203,
        71,
        46,
        53,
        117,
        64
      ],
      "accounts": [
        {
          "name": "manager",
          "writable": true,
          "signer": true,
          "relations": [
            "apartment"
          ]
        },
        {
          "name": "apartment",
          "writable": true
        },
        {
          "name": "flat",
          "docs": [
            "One PDA per flat: the same flat cannot be registered twice."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  108,
                  97,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "apartment"
              },
              {
                "kind": "arg",
                "path": "flatNo"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "flatNo",
          "type": "u16"
        },
        {
          "name": "owner",
          "type": "pubkey"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "apartment",
      "discriminator": [
        5,
        34,
        67,
        113,
        100,
        24,
        148,
        211
      ]
    },
    {
      "name": "flat",
      "discriminator": [
        138,
        115,
        121,
        195,
        196,
        254,
        219,
        63
      ]
    },
    {
      "name": "proposal",
      "discriminator": [
        26,
        94,
        189,
        187,
        116,
        136,
        53,
        33
      ]
    },
    {
      "name": "voteRecord",
      "discriminator": [
        112,
        9,
        123,
        165,
        234,
        9,
        157,
        167
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notManager",
      "msg": "Bu islemi yalnizca yonetici yapabilir"
    },
    {
      "code": 6001,
      "name": "notAuthorized",
      "msg": "Bu islemi yalnizca yonetici veya bir daire sahibi yapabilir"
    },
    {
      "code": 6002,
      "name": "setupLocked",
      "msg": "Kurulum kilitlendi: daire kaydi kapali, degisiklikler yalnizca oylamayla"
    },
    {
      "code": 6003,
      "name": "setupNotLocked",
      "msg": "Kurulum henuz kilitlenmedi"
    },
    {
      "code": 6004,
      "name": "invalidFlatNumber",
      "msg": "Gecersiz daire numarasi"
    },
    {
      "code": 6005,
      "name": "flatsNotAllRegistered",
      "msg": "Tum daireler kaydedilmeden kurulum kilitlenemez"
    },
    {
      "code": 6006,
      "name": "invalidTotalFlats",
      "msg": "Gecersiz toplam daire sayisi"
    },
    {
      "code": 6007,
      "name": "invalidVotingPeriod",
      "msg": "Gecersiz oylama suresi"
    },
    {
      "code": 6008,
      "name": "nameTooLong",
      "msg": "Apartman adi cok uzun"
    },
    {
      "code": 6009,
      "name": "descriptionTooLong",
      "msg": "Aciklama cok uzun"
    },
    {
      "code": 6010,
      "name": "invalidAmount",
      "msg": "Tutar sifirdan buyuk olmali"
    },
    {
      "code": 6011,
      "name": "insufficientVaultBalance",
      "msg": "Kasada yeterli para yok"
    },
    {
      "code": 6012,
      "name": "invalidOwner",
      "msg": "Gecersiz cuzdan adresi"
    },
    {
      "code": 6013,
      "name": "receiptRequired",
      "msg": "Harcama onerisi icin fis hash'i zorunlu"
    },
    {
      "code": 6014,
      "name": "notFlatOwner",
      "msg": "Bu dairenin sahibi degilsiniz"
    },
    {
      "code": 6015,
      "name": "proposalNotActive",
      "msg": "Oneri aktif degil"
    },
    {
      "code": 6016,
      "name": "votingClosed",
      "msg": "Oylama suresi doldu"
    },
    {
      "code": 6017,
      "name": "thresholdNotReached",
      "msg": "Yeterli onay yok: dairelerin yarisindan fazlasi onaylamali"
    },
    {
      "code": 6018,
      "name": "missingAccount",
      "msg": "Gerekli bir hesap eksik"
    },
    {
      "code": 6019,
      "name": "accountMismatch",
      "msg": "Hesap bu apartmana ait degil veya beklenen hesap degil"
    },
    {
      "code": 6020,
      "name": "recipientMismatch",
      "msg": "Alici hesabi onerideki aliciya ait degil"
    },
    {
      "code": 6021,
      "name": "cannotCancel",
      "msg": "Bu oneriyi kapatma yetkiniz yok veya oneri henuz suresi dolmadi"
    },
    {
      "code": 6022,
      "name": "mathOverflow",
      "msg": "Hesaplama tasmasi"
    }
  ],
  "types": [
    {
      "name": "apartment",
      "docs": [
        "An apartment building and its shared vault.",
        "PDA: [\"apartment\", creator]"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creator",
            "docs": [
              "Whoever created the apartment (PDA seed, immutable)."
            ],
            "type": "pubkey"
          },
          {
            "name": "manager",
            "docs": [
              "Current manager. Changes only by vote."
            ],
            "type": "pubkey"
          },
          {
            "name": "mint",
            "docs": [
              "Dues token (tTRY in the hackathon demo)."
            ],
            "type": "pubkey"
          },
          {
            "name": "vault",
            "docs": [
              "Shared vault token account. Owned by this apartment PDA."
            ],
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "totalFlats",
            "docs": [
              "Total number of flats. Fixed at creation, never changes."
            ],
            "type": "u16"
          },
          {
            "name": "registeredFlats",
            "docs": [
              "Number of flats registered during setup."
            ],
            "type": "u16"
          },
          {
            "name": "monthlyDues",
            "docs": [
              "Monthly dues amount (in the token's smallest unit)."
            ],
            "type": "u64"
          },
          {
            "name": "votingPeriod",
            "docs": [
              "How long a proposal stays open for voting (seconds)."
            ],
            "type": "i64"
          },
          {
            "name": "setupLocked",
            "docs": [
              "If true, flat registration is closed and changes happen only by vote."
            ],
            "type": "bool"
          },
          {
            "name": "proposalCount",
            "docs": [
              "Number of proposals opened so far. Used as the next proposal's id."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "flat",
      "docs": [
        "A flat and the wallet linked to it.",
        "PDA: [\"flat\", apartment, flat_no (u16 LE)]"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "apartment",
            "type": "pubkey"
          },
          {
            "name": "flatNo",
            "docs": [
              "Flat number (1..=total_flats)."
            ],
            "type": "u16"
          },
          {
            "name": "owner",
            "docs": [
              "Wallet that votes on behalf of this flat."
            ],
            "type": "pubkey"
          },
          {
            "name": "totalPaid",
            "docs": [
              "Total dues paid into the vault for this flat."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "proposal",
      "docs": [
        "A proposal.",
        "PDA: [\"proposal\", apartment, id (u64 LE)]"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "apartment",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "proposer",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": {
              "defined": {
                "name": "proposalKind"
              }
            }
          },
          {
            "name": "receiptHash",
            "docs": [
              "SHA-256 of the receipt image. A swapped receipt will not match."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "description",
            "type": "string"
          },
          {
            "name": "yesVotes",
            "type": "u16"
          },
          {
            "name": "noVotes",
            "type": "u16"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "deadline",
            "type": "i64"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "proposalStatus"
              }
            }
          },
          {
            "name": "executedAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "proposalKind",
      "docs": [
        "Proposal kinds. Anything that moves money out or changes the rules is a proposal."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "payment",
            "fields": [
              {
                "name": "recipient",
                "type": "pubkey"
              },
              {
                "name": "amount",
                "type": "u64"
              }
            ]
          },
          {
            "name": "changeWallet",
            "fields": [
              {
                "name": "flatNo",
                "type": "u16"
              },
              {
                "name": "newOwner",
                "type": "pubkey"
              }
            ]
          },
          {
            "name": "changeManager",
            "fields": [
              {
                "name": "newManager",
                "type": "pubkey"
              }
            ]
          }
        ]
      }
    },
    {
      "name": "proposalStatus",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "active"
          },
          {
            "name": "executed"
          },
          {
            "name": "cancelled"
          }
        ]
      }
    },
    {
      "name": "voteRecord",
      "docs": [
        "A flat's vote on a proposal.",
        "PDA: [\"vote\", proposal, flat_no (u16 LE)] -> one vote per flat."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "proposal",
            "type": "pubkey"
          },
          {
            "name": "flatNo",
            "type": "u16"
          },
          {
            "name": "voter",
            "type": "pubkey"
          },
          {
            "name": "approve",
            "type": "bool"
          },
          {
            "name": "votedAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ],
  "constants": [
    {
      "name": "apartmentSeed",
      "type": "bytes",
      "value": "[97, 112, 97, 114, 116, 109, 101, 110, 116]"
    },
    {
      "name": "flatSeed",
      "type": "bytes",
      "value": "[102, 108, 97, 116]"
    },
    {
      "name": "proposalSeed",
      "type": "bytes",
      "value": "[112, 114, 111, 112, 111, 115, 97, 108]"
    },
    {
      "name": "vaultSeed",
      "type": "bytes",
      "value": "[118, 97, 117, 108, 116]"
    },
    {
      "name": "voteSeed",
      "type": "bytes",
      "value": "[118, 111, 116, 101]"
    }
  ]
};
