{utp/ut-api.i}
{utp/ut-api-utils.i}
{utp/ut-api-action.i pi-find PUT /~*}
{utp/ut-api-notfound.i}

&IF "{&EMSFND_VERSION}" >= "1.00" &THEN
    {include/i-license-manager.i fcGetOrdemProdMovto MCE}
&ENDIF

def temp-table tt-reporte no-undo like rep-prod use-index codigo
    field it-oper      like oper-ord.it-codigo
    field cod-roteiro  like oper-ord.cod-roteiro
    field op-codigo    like oper-ord.op-codigo init 0
    field pto-controle like oper-ord.pto-controle
    field sequencia    like oper-ord.sequencia
    field nr-trans     like movto-estoq.nr-trans.

{include/i-freeac.i}

PROCEDURE pi-find:

    DEFINE INPUT  PARAM jsonInput   AS JsonObject   NO-UNDO.
    DEFINE OUTPUT PARAM jsonOutput  AS JsonObject   NO-UNDO.

    DEFINE VAR oJsonPayloadObject   AS JsonObject   NO-UNDO.
    DEFINE VAR aJsonPayloadArray    AS JsonArray    NO-UNDO.
    DEFINE VAR iContPayload         AS INTEGER      NO-UNDO.
    DEFINE VAR i-nrOrdProdu         AS INT          NO-UNDO.

    // Criacao do Retorno
    DEFINE VAR oJsonArray   AS JsonArray  NO-UNDO.
    DEFINE VAR oJsonOutput  AS JsonObject NO-UNDO.

    bloco:
    DO ON ERROR UNDO, RETURN 'NOK'
       ON STOP  UNDO, RETURN 'NOK'.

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

            IF oJsonPayloadObject:Has("nrOrdProdu") AND NOT oJsonPayloadObject:IsNull("nrOrdProdu") THEN DO:
                ASSIGN i-nrOrdProdu = oJsonPayloadObject:GetInteger("nrOrdProdu") NO-ERROR.
                IF ERROR-STATUS:ERROR OR i-nrOrdProdu = 0 THEN
                    ASSIGN i-nrOrdProdu = INTEGER(oJsonPayloadObject:GetCharacter("nrOrdProdu")) NO-ERROR.
            END.
        END.

        ASSIGN oJsonArray  = NEW JsonArray()
               oJsonOutput = NEW JsonObject().

        EMPTY TEMP-TABLE tt-reporte.

        FIND FIRST ord-prod NO-LOCK
            WHERE ord-prod.nr-ord-produ = i-nrOrdProdu NO-ERROR.
        IF AVAIL ord-prod THEN DO:
            /* Loop 1 (b10in379.w linhas 796-807): Reportes com movto-estoq esp-docto = 1 (ACA) */
            FOR EACH movto-estoq NO-LOCK
                USE-INDEX operacao
                WHERE movto-estoq.nr-ord-produ = ord-prod.nr-ord-produ
                  AND movto-estoq.esp-docto    = 1
                  AND movto-estoq.it-codigo    = ord-prod.it-codigo,
                FIRST rep-prod OF movto-estoq NO-LOCK:
                IF rep-prod.qt-estorno > 0 THEN NEXT.
                IF CAN-FIND(FIRST movto-mat
                            WHERE movto-mat.nr-reporte   = rep-prod.nr-reporte
                              AND movto-mat.it-codigo    = ord-prod.it-codigo
                              AND movto-mat.esp-docto    = 8
                              AND movto-mat.nr-ord-produ = ord-prod.nr-ord-produ
                            NO-LOCK) THEN NEXT.

                FIND tt-reporte
                    WHERE tt-reporte.nr-reporte = rep-prod.nr-reporte NO-ERROR.
                IF NOT AVAIL tt-reporte THEN DO:
                    CREATE tt-reporte.
                    BUFFER-COPY rep-prod TO tt-reporte.
                END.
                ASSIGN tt-reporte.nr-trans = movto-estoq.nr-trans.
            END.

            /* Loop 2 (b10in379.w linhas 809-830): Reportes por operacao (rep-oper -> rep-prod) */
            FOR EACH rep-oper NO-LOCK
                WHERE rep-oper.nr-ord-produ = ord-prod.nr-ord-produ,
                FIRST rep-prod NO-LOCK
                WHERE rep-prod.nr-reporte = rep-oper.nr-reporte:
                IF rep-prod.qt-estorno > 0 THEN NEXT.
                IF CAN-FIND(FIRST movto-mat
                            WHERE movto-mat.nr-reporte   = rep-prod.nr-reporte
                              AND movto-mat.it-codigo    = ord-prod.it-codigo
                              AND movto-mat.esp-docto    = 8
                              AND movto-mat.nr-ord-produ = ord-prod.nr-ord-produ
                            NO-LOCK) THEN NEXT.

                FIND tt-reporte
                    WHERE tt-reporte.nr-reporte = rep-prod.nr-reporte NO-ERROR.
                IF NOT AVAIL tt-reporte THEN DO:
                    CREATE tt-reporte.
                    BUFFER-COPY rep-prod TO tt-reporte.
                END.
                ASSIGN tt-reporte.it-oper     = rep-oper.it-codigo
                       tt-reporte.op-codigo   = rep-oper.op-codigo
                       tt-reporte.cod-roteiro = rep-oper.cod-roteiro
                       tt-reporte.sequencia   = rep-oper.op-seq.

                FIND FIRST oper-ord
                    WHERE oper-ord.nr-ord-produ = ord-prod.nr-ord-produ
                      AND oper-ord.op-codigo    = rep-oper.op-codigo
                      AND oper-ord.it-codigo    = rep-oper.it-codigo
                      AND oper-ord.cod-roteiro  = rep-oper.cod-roteiro
                    NO-LOCK NO-ERROR.
                IF AVAIL oper-ord THEN
                    ASSIGN tt-reporte.pto-controle = oper-ord.pto-controle.
            END.

            FOR EACH tt-reporte NO-LOCK,
                FIRST ITEM OF tt-reporte NO-LOCK
                BY tt-reporte.nr-reporte DESC:

                oJsonOutput = NEW JsonObject().
                oJsonOutput:ADD("nrOrdProdu",      STRING(ord-prod.nr-ord-produ)).
                oJsonOutput:ADD("itCodigo",        tt-reporte.it-codigo).
                oJsonOutput:ADD("descItem",        fn-free-accent(ITEM.desc-item)).
                oJsonOutput:ADD("qtOrdem",         ord-prod.qt-ordem).
                oJsonOutput:ADD("qtProduzida",     ord-prod.qt-produzida).
                oJsonOutput:ADD("qtRefugada",      ord-prod.qt-refugada).
                oJsonOutput:ADD("codEstabel",      ord-prod.cod-estabel).
                oJsonOutput:ADD("codDepos",        tt-reporte.cod-depos).
                oJsonOutput:ADD("loteSerie",       tt-reporte.lote-serie).
                oJsonOutput:ADD("codRefer",        tt-reporte.cod-refer).
                oJsonOutput:ADD("tipoConEst",      ITEM.tipo-con-est).
                oJsonOutput:ADD("locUnica",        ITEM.loc-unica).

                oJsonOutput:ADD("qtReporte",       tt-reporte.qt-reporte).
                oJsonOutput:ADD("qtEstorno",       tt-reporte.qt-estorno).
                oJsonOutput:ADD("qtAprCond",       tt-reporte.qt-apr-cond).
                oJsonOutput:ADD("qtRefugo",        tt-reporte.qt-refugo).
                oJsonOutput:ADD("nrReporte",       tt-reporte.nr-reporte).
                oJsonOutput:ADD("nroDocto",        tt-reporte.nro-docto).
                oJsonOutput:ADD("serie",           tt-reporte.serie-docto).
                oJsonOutput:ADD("codLocaliz",      tt-reporte.cod-localiz).
                oJsonOutput:ADD("nrTrans",         tt-reporte.nr-trans).
                oJsonOutput:ADD("dtReporte",       tt-reporte.data).
                oJsonOutput:ADD("opCodigo",        tt-reporte.op-codigo).
                oJsonOutput:ADD("codRoteiro",      tt-reporte.cod-roteiro).
                oJsonOutput:ADD("ptoControle",     tt-reporte.pto-controle).
                oJsonOutput:ADD("sequencia",       tt-reporte.sequencia).
                oJsonOutput:ADD("repProd",         tt-reporte.rep-prod).
                oJsonOutput:ADD("estadoOp",        ord-prod.estado).

                oJsonArray:ADD(oJsonOutput).
            END.
        END.

        jsonOutput = JsonAPIResponseBuilder:OK(oJsonArray, FALSE).

    END.

    RETURN 'OK':U.

END PROCEDURE.