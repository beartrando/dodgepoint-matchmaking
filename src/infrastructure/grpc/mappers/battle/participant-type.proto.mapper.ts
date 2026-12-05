import * as battleProto from "../../../../contracts/proto/battle";
import ParticipantTypeEnum from "../../../../domain/battle/enums/participant-type.enum";

export class ParticipantTypeProtoMapper {
    /** UNSPECIFIED и неизвестные значения — человек (null). */
    static toDomain(type: battleProto.ParticipantType | undefined | null): ParticipantTypeEnum | null {
        return type === battleProto.ParticipantType.PARTICIPANT_TYPE_BOT ? ParticipantTypeEnum.Bot : null;
    }
}

export default ParticipantTypeProtoMapper;
