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
        "Öneriyi kapatır (açan kişi geri çeker ya da süresi dolmuş başarısız öneri)."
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
        "Daire sahibi onay ya da ret verir. Daire başına tek oy."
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
        "Yeni bir öneri açar (harcama, cüzdan değişikliği, yönetici değişikliği)."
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
            "Kasa bakiyesini kontrol etmek için."
          ]
        },
        {
          "name": "proposerFlat",
          "docs": [
            "Daire sahibi olarak öneri açılıyorsa, öneriyi açanın dairesi."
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
        "Yeterli onay varsa öneriyi uygular. Herkes çağırabilir."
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
        "Kurulumu kilitler. Bundan sonra her değişiklik oylamayla."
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
        "Apartmanı ve ortak kasayı oluşturur. Toplam daire sayısı burada sabitlenir."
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
            "Apartmanı kuran kişi. İlk yönetici olur."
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
            "Aidat için kullanılan token (hackathon'da tTRY)."
          ]
        },
        {
          "name": "vault",
          "docs": [
            "Ortak kasa. Sahibi apartman PDA'sı: hiçbir kişinin anahtarı yok."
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
        "Aidatı ortak kasaya yatırır."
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
        "Bir daireyi bir cüzdana bağlar (yalnızca kurulumda, daire başına bir kez)."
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
            "Daire başına tek PDA: aynı daire iki kez kaydedilemez."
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
        "Bir apartman ve onun ortak kasası.",
        "PDA: [\"apartment\", creator]"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creator",
            "docs": [
              "Apartmanı kuran kişi (PDA tohumu, değişmez)."
            ],
            "type": "pubkey"
          },
          {
            "name": "manager",
            "docs": [
              "Şu anki yönetici. Yalnızca oylamayla değişir."
            ],
            "type": "pubkey"
          },
          {
            "name": "mint",
            "docs": [
              "Aidat token'ı (hackathon'da tTRY)."
            ],
            "type": "pubkey"
          },
          {
            "name": "vault",
            "docs": [
              "Ortak kasa token hesabı. Sahibi bu apartman PDA'sı."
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
              "Toplam daire sayısı. Kurulumda sabitlenir, asla değişmez."
            ],
            "type": "u16"
          },
          {
            "name": "registeredFlats",
            "docs": [
              "Kurulum sırasında kaydedilen daire sayısı."
            ],
            "type": "u16"
          },
          {
            "name": "monthlyDues",
            "docs": [
              "Aylık aidat tutarı (token'ın en küçük biriminde)."
            ],
            "type": "u64"
          },
          {
            "name": "votingPeriod",
            "docs": [
              "Bir önerinin oylamaya açık kalacağı süre (saniye)."
            ],
            "type": "i64"
          },
          {
            "name": "setupLocked",
            "docs": [
              "true ise daire kaydı kapalıdır, değişiklikler yalnızca oylamayla yapılır."
            ],
            "type": "bool"
          },
          {
            "name": "proposalCount",
            "docs": [
              "Açılan öneri sayısı. Yeni önerinin numarası olarak kullanılır."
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
        "Bir daire ve ona bağlı cüzdan.",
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
              "Daire numarası (1..=total_flats)."
            ],
            "type": "u16"
          },
          {
            "name": "owner",
            "docs": [
              "Bu daire adına oy veren cüzdan."
            ],
            "type": "pubkey"
          },
          {
            "name": "totalPaid",
            "docs": [
              "Bu daire adına kasaya yatırılan toplam aidat."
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
        "Bir öneri.",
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
              "Fiş görselinin SHA-256 hash'i. Fiş sonradan değiştirilirse eşleşmez."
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
        "Öneri türleri. Kasadan çıkan her şey ve kuralları değiştiren her şey bir öneridir."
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
        "Bir dairenin bir öneriye verdiği oy.",
        "PDA: [\"vote\", proposal, flat_no (u16 LE)] -> daire başına tek oy."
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
