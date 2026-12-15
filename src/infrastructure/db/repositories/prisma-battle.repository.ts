import {BattleStatus, PrismaClient} from "@prisma/client";

import BattleRepository, {BattleCloseCommand, BattleJoinResult, BattleLeaveResult} from "../../../domain/battle/battle.repository";
import BattleEntity from "../../../domain/battle/battle.entity";
import BattleDbMapper from "../mappers/battle.mapper";
import BattleStatusMapper from "../mappers/battle/status.mapper";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleStatusVo from "../../../domain/battle/value-objects/battle-status.vo";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";
import GameEnum from "../../../domain/battle/enums/game.enum";

/** Статусы битв в очереди: набирается (CREATED) или идёт (MATCHED). */
const OPEN_STATUSES = [BattleStatus.Created, BattleStatus.Matched];

/** Ключ pg_advisory_xact_lock, которым сериализуется создание битв. */
const CREATE_BATTLE_LOCK_KEY = 0x6d6d_6261; // "mmba"

export class PrismaBattleRepository implements BattleRepository {

    constructor(
        private readonly prisma: PrismaClient,
        /** Размер комнаты (domainBattleConfig.battleSize). */
        private readonly battleSize: number,
        /** Сколько участников нужно для старта (domainBattleConfig.battleStartSize). */
        private readonly battleStartSize: number,
        /** Сколько секунд после входа игнорировать его «ушёл» из battle_updated (TASK-43). */
        private readonly departedGrace: number = 0,
    ) {
    }

    async findById(id: BattleId): Promise<BattleEntity | null> {
        const battle = await this.prisma.battle.findUnique({where: {id: id.value}});

        return battle ? BattleDbMapper.toDomain(battle) : null;
    }

    async save(battle: BattleEntity): Promise<BattleEntity> {
        const battleDb = BattleDbMapper.toPersistence(battle);
        const {id, ...update} = battleDb;

        const result = await this.prisma.battle.upsert({
            where: {id},
            create: battleDb,
            update,
        });

        return BattleDbMapper.toDomain(result);
    }

    async findActiveByProfileId(profileId: ProfileId, game: GameEnum | null = null): Promise<BattleEntity | null> {
        const battle = await this.prisma.battle.findFirst({
            where: {
                status: {in: OPEN_STATUSES},
                activePlayerIds: {has: profileId.value},
                ...(game ? {game} : {}),
            },
            orderBy: {createdAt: "desc"},
        });

        return battle ? BattleDbMapper.toDomain(battle) : null;
    }

    async findIncompleteForProfile(profileId: ProfileId, noBotsOnly: boolean = false, game: GameEnum | null = null): Promise<BattleEntity | null> {
        const id = await this.incompleteIdForProfile(this.prisma, profileId, noBotsOnly, game);

        return id ? this.findById(new BattleId(id)) : null;
    }

    /**
     * Создание битвы сериализовано advisory-локом: два одновременных Init при пустой
     * очереди не создают две битвы — второй после лока видит битву первого и получает null.
     */
    async createIfNoIncomplete(battle: BattleEntity, profileId: ProfileId): Promise<BattleEntity | null> {
        return this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${CREATE_BATTLE_LOCK_KEY}::bigint)`;

            if (await this.incompleteIdForProfile(tx, profileId, battle.noBots, battle.game)) {
                return null;
            }

            const created = await tx.battle.create({data: BattleDbMapper.toPersistence(battle)});

            return BattleDbMapper.toDomain(created);
        });
    }

    /**
     * Самая старая неполная битва в очереди, где игрок сейчас не активен (TASK-33):
     * прошлая битва (выбыл, вышел сам) тоже подходит. noBotsOnly — только «без ботов» (TASK-39).
     * game — только битвы этой игры (TASK-60); null — любой.
     */
    private async incompleteIdForProfile(
        client: Pick<PrismaClient, "$queryRaw">,
        profileId: ProfileId,
        noBotsOnly: boolean,
        game: GameEnum | null,
    ): Promise<string | null> {
        const rows = await client.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "battles"
            WHERE "status" IN (${BattleStatus.Created}::"BattleStatus", ${BattleStatus.Matched}::"BattleStatus")
              AND cardinality("active_player_ids") < ${this.battleSize}
              AND NOT (${profileId.value} = ANY("active_player_ids"))
              AND NOT "training"
              AND (NOT ${noBotsOnly}::boolean OR "no_bots")
              AND (${game}::text IS NULL OR "game"::text = ${game}::text)
            ORDER BY "created_at" ASC
            LIMIT 1
        `;

        return rows[0]?.id ?? null;
    }

    /**
     * Атомарный вход: игрок добавляется, только если битва в очереди, не заполнена
     * и он в ней сейчас не активен. Выбывший или ушедший возвращается: в историю
     * (player_ids) повторно не пишется; бот дописывается в bot_ids. Набравшая battleStartSize битва CREATED переходит в MATCHED.
     */
    async join(profileId: ProfileId, battleId: BattleId, type: ParticipantTypeEnum | null, rejoin: boolean = false): Promise<BattleJoinResult | null> {
        const bot = type === ParticipantTypeEnum.Bot;

        const rows = await this.prisma.$queryRaw<Array<{ previous_status: BattleStatus }>>`
            WITH previous AS (
                SELECT "id", "status", ${profileId.value} = ANY("player_ids") AS "rejoined"
                FROM "battles"
                WHERE "id" = ${battleId.value}
                FOR UPDATE
            )
            UPDATE "battles" b
            SET "player_ids" = CASE
                    WHEN previous."rejoined" THEN b."player_ids"
                    ELSE array_append(b."player_ids", ${profileId.value})
                END,
                "active_player_ids" = array_append(b."active_player_ids", ${profileId.value}),
                "left_player_ids" = array_remove(b."left_player_ids", ${profileId.value}),
                "joined_at" = b."joined_at" || jsonb_build_object(${profileId.value}::text, now()),
                "bot_ids" = CASE
                    WHEN ${bot}::boolean AND NOT (${profileId.value} = ANY(b."bot_ids"))
                        THEN array_append(b."bot_ids", ${profileId.value})
                    ELSE b."bot_ids"
                END,
                "humans_seen" = b."humans_seen" OR NOT ${bot}::boolean,
                "humanless_since" = CASE
                    WHEN ${bot}::boolean THEN b."humanless_since"
                    ELSE NULL
                END,
                "status" = CASE
                    WHEN b."status" = ${BattleStatus.Created}::"BattleStatus"
                         AND cardinality(b."active_player_ids") + 1 >= ${this.battleStartSize}
                        THEN ${BattleStatus.Matched}::"BattleStatus"
                    ELSE b."status"
                END,
                "updated_at" = now()
            FROM previous
            WHERE b."id" = previous."id"
              AND b."status" IN (${BattleStatus.Created}::"BattleStatus", ${BattleStatus.Matched}::"BattleStatus")
              AND cardinality(b."active_player_ids") < ${this.battleSize}
              AND NOT (${profileId.value} = ANY(b."active_player_ids"))
              AND (${rejoin}::boolean OR NOT (${profileId.value} = ANY(b."left_player_ids")))
              AND NOT (${bot}::boolean AND b."no_bots")
              AND (NOT b."training" OR ${bot}::boolean OR previous."rejoined")
            RETURNING previous."status" AS previous_status
        `;

        if (!rows.length) {
            return null;
        }

        const battle = await this.findById(battleId);

        if (!battle) {
            throw new Error("Battle disappeared after successful update.");
        }

        return {
            battle,
            previousStatus: BattleStatusMapper.toDomain(rows[0].previous_status).value,
        };
    }

    /**
     * Отсчёт «только боты» — как trackHumanless, по составу после ухода. Игрок, вошедший
     * меньше departedGrace секунд назад, не убирается (TASK-43): снимок engine мог быть
     * снят до его возвращения.
     */
    async removeActive(battleId: BattleId, profileIds: ProfileId[]): Promise<void> {
        if (!profileIds.length) {
            return;
        }

        const departed = profileIds.map(id => id.value);

        await this.prisma.$executeRaw`
            WITH remaining AS (
                SELECT "id", ARRAY(
                    SELECT unnest("active_player_ids")
                    EXCEPT
                    SELECT d FROM unnest(${departed}::text[]) AS d
                    WHERE COALESCE(("joined_at" ->> d)::timestamptz, '-infinity'::timestamptz)
                          <= now() - ${this.departedGrace}::int * interval '1 second'
                ) AS "active"
                FROM "battles"
                WHERE "id" = ${battleId.value}
                FOR UPDATE
            )
            UPDATE "battles" b
            SET "active_player_ids" = remaining."active",
                "humanless_since" = CASE
                    WHEN b."humans_seen" AND remaining."active" <@ b."bot_ids"
                        THEN COALESCE(b."humanless_since", now())
                    ELSE NULL
                END,
                "updated_at" = now()
            FROM remaining
            WHERE b."id" = remaining."id"
              AND b."active_player_ids" && ${departed}::text[]
        `;
    }

    async close(battleId: BattleId, status: BattleStatusEnum): Promise<void> {
        const target = BattleStatusVo.create(status);

        await this.prisma.battle.updateMany({
            where: {
                id: battleId.value,
                status: {
                    in: target.overwritableStatuses()
                        .map(value => BattleStatusMapper.toPersistence(BattleStatusVo.create(value))),
                },
            },
            data: {
                status: BattleStatusMapper.toPersistence(target),
                activePlayerIds: [],
            },
        });
    }

    async leave(profileId: ProfileId, battleId: BattleId): Promise<BattleLeaveResult | null> {
        const rows = await this.prisma.$queryRaw<Array<{ previous_status: BattleStatus }>>`
            WITH previous AS (
                SELECT "id", "status", array_remove("active_player_ids", ${profileId.value}) AS "active"
                FROM "battles"
                WHERE "id" = ${battleId.value}
                FOR UPDATE
            )
            UPDATE "battles" b
            SET "active_player_ids" = previous."active",
                "left_player_ids" = CASE
                    WHEN ${profileId.value} = ANY(b."left_player_ids") THEN b."left_player_ids"
                    ELSE array_append(b."left_player_ids", ${profileId.value})
                END,
                "status" = CASE
                    WHEN b."status" = ${BattleStatus.Created}::"BattleStatus" AND cardinality(previous."active") = 0
                        THEN ${BattleStatus.Cancelled}::"BattleStatus"
                    ELSE b."status"
                END,
                "humanless_since" = CASE
                    WHEN b."status" <> ${BattleStatus.Matched}::"BattleStatus" THEN b."humanless_since"
                    WHEN b."humans_seen" AND previous."active" <@ b."bot_ids"
                        THEN COALESCE(b."humanless_since", now())
                    ELSE NULL
                END,
                "updated_at" = now()
            FROM previous
            WHERE b."id" = previous."id"
              AND b."status" IN (${BattleStatus.Created}::"BattleStatus", ${BattleStatus.Matched}::"BattleStatus")
              AND ${profileId.value} = ANY(b."active_player_ids")
            RETURNING previous."status" AS previous_status
        `;

        if (!rows.length) {
            return null;
        }

        const battle = await this.findById(battleId);

        if (!battle) {
            throw new Error("Battle disappeared after successful update.");
        }

        return {
            battle,
            previousStatus: BattleStatusMapper.toDomain(rows[0].previous_status).value,
        };
    }

    async touchQueue(presences: Array<{ battleId: BattleId; profileId: ProfileId }>): Promise<void> {
        if (!presences.length) {
            return;
        }

        await this.prisma.$executeRaw`
            UPDATE "battles" b
            SET "updated_at" = now()
            FROM unnest(
                ${presences.map(p => p.battleId.value)}::text[],
                ${presences.map(p => p.profileId.value)}::text[]
            ) AS t("battle_id", "profile_id")
            WHERE b."id" = t."battle_id"
              AND b."status" = ${BattleStatus.Created}::"BattleStatus"
              AND t."profile_id" = ANY(b."active_player_ids")
        `;
    }

    async expireQueue(since: Date): Promise<BattleId[]> {
        const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
            UPDATE "battles"
            SET "status" = ${BattleStatus.TimeOut}::"BattleStatus",
                "active_player_ids" = '{}',
                "updated_at" = now()
            WHERE "status" = ${BattleStatus.Created}::"BattleStatus"
              AND "updated_at" < ${since}
            RETURNING "id"
        `;

        return rows.map(row => new BattleId(row.id));
    }

    async closeHumanless(since: Date, command: BattleCloseCommand): Promise<BattleId[]> {
        return this.prisma.$transaction(async tx => {
            const rows = await tx.$queryRaw<Array<{ id: string }>>`
                UPDATE "battles"
                SET "status" = ${BattleStatus.Finished}::"BattleStatus",
                    "active_player_ids" = '{}',
                    "updated_at" = now()
                WHERE "status" = ${BattleStatus.Matched}::"BattleStatus"
                  AND "humanless_since" <= ${since}
                  -- TASK-43: устаревшая отметка не закрывает битву с активным человеком
                  AND "active_player_ids" <@ "bot_ids"
                RETURNING "id"
            `;
            const closed = rows.map(row => new BattleId(row.id));

            for (const battleId of closed) {
                await command(battleId, tx);
            }

            return closed;
        });
    }
}

export default PrismaBattleRepository;
