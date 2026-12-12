{utp/ut-api.i}
{utp/ut-api-utils.i}
{utp/ut-api-action.i pi-find PUT /~*}
{utp/ut-api-notfound.i}

&IF "{&EMSFND_VERSION}" >= "1.00" &THEN
    {include/i-license-manager.i fcGetOrdemProdEst MCE}
&ENDIF

{include/i-freeac.i}

DEFINE TEMP-TABLE tt-ord-sel NO-UNDO
    FIELD seq-ordem AS INTEGER
    FIELD rw-ord    AS ROWID
    INDEX idx-seq IS PRIMARY seq-ordem.

PROCEDURE pi-find:

    DEFINE INPUT  PARAM jsonInput   AS JsonObject   NO-UNDO.
    DEFINE OUTPUT PARAM jsonOutput  AS JsonObject   NO-UNDO.

    DEFINE VAR oJsonPayloadObject   AS JsonObject   NO-UNDO.
    DEFINE VAR aJsonPayloadArray    AS JsonArray    NO-UNDO.
    DEFINE VAR iContPayload         AS INTEGER      NO-UNDO.
    DEFINE VAR iPrimOrdManut        AS INTEGER      NO-UNDO.
    DEFINE VAR c-CodEstabel         AS CHAR         NO-UNDO.
    DEFINE VAR c-dscSituacao        AS CHAR         NO-UNDO.
    DEFINE VAR iNrOrdProdu          AS INTEGER      NO-UNDO.
    DEFINE VAR cItCodigo            AS CHAR         NO-UNDO.
    DEFINE VAR dtCorte              AS DATE         NO-UNDO.
    DEFINE VAR l-tem-movto          AS LOGICAL      NO-UNDO.
    DEFINE VAR iContReg             AS INTEGER      NO-UNDO.
    DEFINE VAR iMaxReg              AS INTEGER      NO-UNDO INITIAL 300.

    // Criacao do Retorno
    DEFINE VAR oJsonArray   AS JsonArray  NO-UNDO.
    DEFINE VAR oJsonOutput  AS JsonObject NO-UNDO.

    bloco:
    DO ON ERROR UNDO, RETURN 'NOK'
       ON STOP  UNDO, RETURN 'NOK'.

        EMPTY TEMP-TABLE tt-ord-sel.

        aJsonPayloadArray = NEW JsonArray().
        IF jsonInput:Has("payload") THEN DO:
            aJsonPayloadArray = jsonInput:getJSONArray("payload") NO-ERROR.
            IF aJsonPayloadArray = ? OR aJsonPayloadArray:LENGTH = 0 THEN DO:
                oJsonPayloadObject = CAST(jsonInput:getJSONObject("payload"), "JSONObject") NO-ERROR.
                IF VALID-OBJECT(oJsonPayloadObject) THEN DO:
                    aJsonPayloadArray = NEW JsonArray().
                    aJsonPayloadArray:ADD(oJsonPayloadObject).
                END.
            END.
        END.
        ELSE DO:
            aJsonPayloadArray:ADD(jsonInput).
        END.

        IF NOT TYPE-OF(aJsonPayloadArray, JsonArray) OR aJsonPayloadArray:LENGTH = 0 THEN DO:
            RUN setErrorResponse('Parƒmetro NÆo ‚ Array', OUTPUT jsonOutput).
            RETURN 'NOK'.
        END.

        DO iContPayload = 1 TO aJsonPayloadArray:LENGTH ON ERROR UNDO, LEAVE:
            oJsonPayloadObject = aJsonPayloadArray:GetJsonObject(iContPayload).

            IF oJsonPayloadObject:Has("codEstabel") AND NOT oJsonPayloadObject:IsNull("codEstabel") THEN
                ASSIGN c-CodEstabel = oJsonPayloadObject:GetCharacter("codEstabel") NO-ERROR.

            IF oJsonPayloadObject:Has("nrOrdProdu") AND NOT oJsonPayloadObject:IsNull("nrOrdProdu") THEN DO:
                ASSIGN iNrOrdProdu = oJsonPayloadObject:GetInteger("nrOrdProdu") NO-ERROR.
                IF ERROR-STATUS:ERROR OR iNrOrdProdu = 0 THEN
                    ASSIGN iNrOrdProdu = INTEGER(oJsonPayloadObject:GetCharacter("nrOrdProdu")) NO-ERROR.
            END.

            IF oJsonPayloadObject:Has("itCodigo") AND NOT oJsonPayloadObject:IsNull("itCodigo") THEN
                ASSIGN cItCodigo = oJsonPayloadObject:GetCharacter("itCodigo") NO-ERROR.

            IF oJsonPayloadObject:Has("dtCorte") AND NOT oJsonPayloadObject:IsNull("dtCorte") THEN DO:
                ASSIGN dtCorte = oJsonPayloadObject:GetDate("dtCorte") NO-ERROR.
                IF dtCorte = ? THEN
                    ASSIGN dtCorte = DATE(oJsonPayloadObject:GetCharacter("dtCorte")) NO-ERROR.
            END.

            IF oJsonPayloadObject:Has("limite") AND NOT oJsonPayloadObject:IsNull("limite") THEN DO:
                ASSIGN iMaxReg = oJsonPayloadObject:GetInteger("limite") NO-ERROR.
                IF ERROR-STATUS:ERROR OR iMaxReg <= 0 THEN
                    ASSIGN iMaxReg = 300.
                IF iMaxReg > 1000 THEN
                    ASSIGN iMaxReg = 1000.
            END.
        END.

        IF dtCorte = ? AND jsonInput:Has("dtCorte") AND NOT jsonInput:IsNull("dtCorte") THEN DO:
            ASSIGN dtCorte = jsonInput:GetDate("dtCorte") NO-ERROR.
            IF dtCorte = ? THEN
                ASSIGN dtCorte = DATE(jsonInput:GetCharacter("dtCorte")) NO-ERROR.
        END.

        ASSIGN iPrimOrdManut = 0.
        FIND FIRST param-mi NO-LOCK NO-ERROR.
        IF AVAIL param-mi THEN
            ASSIGN iPrimOrdManut = param-mi.prim-ord-man-mi.

        FIND FIRST param-cp NO-LOCK NO-ERROR.

        ASSIGN c-dscSituacao = ''
               iContReg      = 0
               oJsonArray    = NEW JsonArray()
               oJsonOutput   = NEW JsonObject().

        IF iNrOrdProdu > 0 THEN DO:
            FOR EACH ord-prod NO-LOCK
                WHERE ord-prod.nr-ord-produ = iNrOrdProdu,
                FIRST ITEM OF ord-prod NO-LOCK:
                ASSIGN iContReg = iContReg + 1.
                CREATE tt-ord-sel.
                ASSIGN tt-ord-sel.seq-ordem = iContReg
                       tt-ord-sel.rw-ord    = ROWID(ord-prod).
            END.
        END.
        ELSE DO:
            FOR EACH ord-prod NO-LOCK
                WHERE ord-prod.cod-estabel = c-CodEstabel
                  AND ord-prod.estado      < 7
                  AND ord-prod.origem     <> "MV"
                  AND (ord-prod.qt-produzida > 0 OR ord-prod.qt-refugada > 0)
                  AND (IF iPrimOrdManut > 0 THEN
                          ord-prod.nr-ord-produ < iPrimOrdManut
                       ELSE TRUE)
                  AND (IF cItCodigo <> "" AND cItCodigo <> ? THEN
                          ord-prod.it-codigo BEGINS cItCodigo
                       ELSE TRUE)
                  AND (IF dtCorte <> ? THEN
                          (ord-prod.dt-emissao >= dtCorte OR ord-prod.dt-termino >= dtCorte)
                       ELSE TRUE),
                FIRST ITEM OF ord-prod NO-LOCK
                BY ord-prod.nr-ord-produ DESC:

                /* Regra CE0313/CP0313 (b10in379.w): apenas OPs com reporte pendente de estorno */
                ASSIGN l-tem-movto = NO.

                FOR EACH movto-estoq NO-LOCK
                    USE-INDEX operacao
                    WHERE movto-estoq.nr-ord-produ = ord-prod.nr-ord-produ
                      AND movto-estoq.esp-docto    = 1
                      AND movto-estoq.it-codigo    = ord-prod.it-codigo,
                    FIRST rep-prod OF movto-estoq NO-LOCK:
                    IF rep-prod.qt-estorno = 0
                    AND NOT CAN-FIND(FIRST movto-mat
                                     WHERE movto-mat.nr-reporte   = rep-prod.nr-reporte
                                       AND movto-mat.it-codigo    = ord-prod.it-codigo
                                       AND movto-mat.esp-docto    = 8
                                       AND movto-mat.nr-ord-produ = ord-prod.nr-ord-produ
                                     NO-LOCK) THEN DO:
                        ASSIGN l-tem-movto = YES.
                        LEAVE.
                    END.
                END.

                IF NOT l-tem-movto THEN DO:
                    FOR EACH rep-oper NO-LOCK
                        WHERE rep-oper.nr-ord-produ = ord-prod.nr-ord-produ,
                        FIRST rep-prod NO-LOCK
                        WHERE rep-prod.nr-reporte = rep-oper.nr-reporte:
                        IF rep-prod.qt-estorno = 0
                        AND NOT CAN-FIND(FIRST movto-mat
                                         WHERE movto-mat.nr-reporte   = rep-prod.nr-reporte
                                           AND movto-mat.it-codigo    = ord-prod.it-codigo
                                           AND movto-mat.esp-docto    = 8
                                           AND movto-mat.nr-ord-produ = ord-prod.nr-ord-produ
                                         NO-LOCK) THEN DO:
                            ASSIGN l-tem-movto = YES.
                            LEAVE.
                        END.
                    END.
                END.

                IF NOT l-tem-movto THEN NEXT.

                ASSIGN iContReg = iContReg + 1.
                IF iContReg > iMaxReg THEN LEAVE.

                CREATE tt-ord-sel.
                ASSIGN tt-ord-sel.seq-ordem = iContReg
                       tt-ord-sel.rw-ord    = ROWID(ord-prod).
            END.
        END.

        FOR EACH tt-ord-sel NO-LOCK
            BY tt-ord-sel.seq-ordem:
            FIND FIRST ord-prod
                WHERE ROWID(ord-prod) = tt-ord-sel.rw-ord
                NO-LOCK NO-ERROR.
            IF NOT AVAIL ord-prod THEN NEXT.

            FIND FIRST ITEM OF ord-prod NO-LOCK NO-ERROR.
            IF NOT AVAIL ITEM THEN NEXT.

            oJsonOutput = NEW JsonObject().
            oJsonOutput:ADD("nrOrdProdu",      STRING(ord-prod.nr-ord-produ)).
            oJsonOutput:ADD("itCodigo",        ord-prod.it-codigo).
            oJsonOutput:ADD("descItem",        fn-free-accent(ITEM.desc-item)).
            oJsonOutput:ADD("qtOrdem",         ord-prod.qt-ordem).
            oJsonOutput:ADD("qtProduzida",     ord-prod.qt-produzida).
            oJsonOutput:ADD("qtRefugada",      ord-prod.qt-refugada).
            oJsonOutput:ADD("qtSaldo",         ord-prod.qt-ordem - ord-prod.qt-produzida).
            oJsonOutput:ADD("estado",          ord-prod.estado).
            oJsonOutput:ADD("repProd",         ord-prod.rep-prod).
            oJsonOutput:ADD("codUnidNegoc",    ord-prod.cod-unid-negoc).
            oJsonOutput:ADD("un",              ord-prod.un).
            oJsonOutput:ADD("codEstabel",      ord-prod.cod-estabel).
            oJsonOutput:ADD("codDepos",        ord-prod.cod-depos).
            oJsonOutput:ADD("nrLinha",         ord-prod.nr-linha).
            oJsonOutput:ADD("loteSerie",       ord-prod.lote-serie).
            oJsonOutput:ADD("dtEmissao",       ord-prod.dt-emissao).
            oJsonOutput:ADD("dtInicio",        ord-prod.dt-inicio).
            oJsonOutput:ADD("dtTermino",       ord-prod.dt-termino).
            oJsonOutput:ADD("cdPlanejado",     ord-prod.cd-planejado).

            CASE ord-prod.estado:
                WHEN 1 THEN ASSIGN c-dscSituacao = 'NÆo Iniciada'.
                WHEN 2 THEN ASSIGN c-dscSituacao = 'Liberada'.
                WHEN 3 THEN ASSIGN c-dscSituacao = 'Reservada'.
                WHEN 4 THEN ASSIGN c-dscSituacao = 'Separada'.
                WHEN 5 THEN ASSIGN c-dscSituacao = 'Requisitada'.
                WHEN 6 THEN ASSIGN c-dscSituacao = 'Iniciada'.
                WHEN 7 THEN ASSIGN c-dscSituacao = 'Finalizada'.
                WHEN 8 THEN ASSIGN c-dscSituacao = 'Terminada'.
                OTHERWISE ASSIGN c-dscSituacao = ''.
            END CASE.

            oJsonOutput:ADD("codRefer",        ord-prod.cod-refer).
            oJsonOutput:ADD("dscSituacao",     c-dscSituacao).
            oJsonOutput:ADD("tipoConEst",      ITEM.tipo-con-est).
            oJsonOutput:ADD("locUnica",        ITEM.loc-unica).
            oJsonOutput:ADD("ctRefugo",        IF AVAIL param-cp THEN param-cp.ct-refugo ELSE '').
            oJsonOutput:ADD("scRefugo",        IF AVAIL param-cp THEN param-cp.sc-refugo ELSE '').

            oJsonArray:ADD(oJsonOutput).
        END.

        jsonOutput = JsonAPIResponseBuilder:OK(oJsonArray, FALSE).

    END.

    RETURN 'OK':U.

END PROCEDURE.